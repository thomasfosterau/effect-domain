/**
 * An aggregate's repository on one leaf of an effect-drizzle-ext version
 * chain: an instance is a node, and the chain's head version is its
 * concurrency token.
 *
 * @since 0.1.0
 */
import type {
  ChainSnapshot,
  ChainWrite,
  LeafChain,
  NodeAlreadyExists,
  NodeNotFound,
  StaleVersion,
  VersionConflict as ChainVersionConflict,
} from "@thomasfosterau/effect-drizzle-ext-pg/Chain";
import { type ClassifiedError, classifyError } from "@thomasfosterau/effect-drizzle-ext/Errors";
import type { Aggregate, Tagged } from "@thomasfosterau/effect-domain/Aggregate";
import {
  ConstraintViolated,
  type TransientFailure,
  VersionConflict,
} from "@thomasfosterau/effect-domain/Errors";
import type * as Repository from "@thomasfosterau/effect-domain/Repository";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Schema from "effect/Schema";
import { currentTransaction, fromDriverError } from "./Transaction.ts";

/** The chain failures that mean another writer got there first. */
type ChainConflict = NodeAlreadyExists | NodeNotFound | StaleVersion | ChainVersionConflict;

const isChainConflict = (error: unknown): error is ChainConflict =>
  P.isTagged(error, "NodeAlreadyExists") ||
  P.isTagged(error, "NodeNotFound") ||
  P.isTagged(error, "StaleVersion") ||
  P.isTagged(error, "VersionConflict");

/** What a classified violation says about the constraint it broke; a NOT NULL names none. */
interface ViolationFacts {
  readonly constraint: Option.Option<string>;
  readonly table: Option.Option<string>;
  readonly detail: Option.Option<string>;
}

const factsOf: (error: ClassifiedError) => Option.Option<ViolationFacts> =
  Match.type<ClassifiedError>().pipe(
    Match.tag("UniqueViolation", "ForeignKeyViolation", ({ constraint, table, detail }) =>
      Option.some({ constraint, table, detail }),
    ),
    Match.tag("CheckViolation", "ExclusionViolation", ({ constraint, table }) =>
      Option.some({ constraint, table, detail: Option.none() }),
    ),
    Match.orElse(() => Option.none()),
  );

/**
 * How {@link layer} maps between an aggregate's state and the leaf's columns.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<Id, State, S, C, P, IE, VE, E, I, KL, KP, ST> {
  /** The leaf's chain, from `makeVersionChain(...)[leaf]`. */
  readonly chain: LeafChain<S, C, P, IE, VE, E, I, KL, KP, ST>;
  /** The database's `CurrentTransaction`, which every chain operation requires. */
  readonly CurrentTransaction: Context.Key<I, unknown>;
  /** The aggregate's state at a stored version. */
  readonly fromRow: (snapshot: ChainSnapshot<S, KL>, id: Id) => State;
  /**
   * The columns to write for a state, as the leaf's create state and as its
   * update patch. Give every column (`null` for an empty one): an absent key
   * carries the previous value forward.
   */
  readonly toRow: (state: State) => C & P;
  /** The acting account recorded on each version; absent, none. */
  readonly actor?: string;
}

/**
 * `aggregate`'s repository over a version-chain leaf.
 *
 * - `load` reads the head and that version's snapshot. An unknown id, or a
 *   node whose head is a tombstone, is absent.
 * - `save` without an expected version creates the node at version `0`; with
 *   one, it appends the next version only if the head is still the expected
 *   one. A taken id, a moved head or a concurrent writer's collision on the
 *   chain's `(id, version)` key all fail `VersionConflict` (`AGG-001`).
 * - A save that breaks another named unique, foreign key, check or exclusion
 *   constraint fails `ConstraintViolated` with the constraint's name, table
 *   and detail (`AGG-003`).
 * - A driver failure is `TransientFailure` when a retry may succeed, and a
 *   defect otherwise. Every operation requires `InTransaction` and runs on the
 *   open `CurrentTransaction`; called outside one, it dies.
 *
 * The node id is the aggregate id's encoded string, so the leaf's id column
 * must accept it (a UUID for derived trees).
 *
 * @category layers
 * @since 0.1.0
 */
export const layer = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
  S,
  C,
  P,
  IE,
  VE,
  E,
  I,
  KL,
  KP,
  ST,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  options: Options<Id, State, S, C, P, IE, VE, E, I, KL, KP, ST>,
): Layer.Layer<Repository.For<Name>> => {
  const { chain, CurrentTransaction, fromRow, toRow } = options;
  const actor = options.actor;
  const encode = Schema.encodeSync(aggregate.id);
  const conflict = (id: Id) => new VersionConflict({ aggregate: aggregate.name, id: encode(id) });

  /** A write's driver failure: a named constraint violation, or whatever `fromDriverError` makes of it. */
  const fromWriteError = (
    id: Id,
    error: E,
  ): Effect.Effect<never, ConstraintViolated | TransientFailure> =>
    classifyError(error).pipe(
      Option.flatMap(factsOf),
      Option.flatMap(({ constraint, table, detail }) =>
        Option.map(
          constraint,
          (name) =>
            new ConstraintViolated({
              aggregate: aggregate.name,
              id: encode(id),
              constraint: name,
              table,
              detail,
              cause: error,
            }),
        ),
      ),
      Option.match({ onNone: () => fromDriverError(error), onSome: Effect.fail }),
    );

  /** Runs a chain operation on the open transaction. */
  const onTransaction = <A, E2>(operation: Effect.Effect<A, E2, I>) =>
    Effect.flatMap(currentTransaction(CurrentTransaction, `${aggregate.name} repository`), (open) =>
      Effect.provideService(operation, CurrentTransaction, open),
    );

  const load = Effect.fn(`${aggregate.name}.load`)(function* (id: Id) {
    const key = encode(id);
    return yield* onTransaction(
      Effect.gen(function* () {
        const head = yield* chain.head(key);
        if (Option.isNone(head) || head.value.action === "delete") {
          return Option.none<Repository.Loaded<State>>();
        }
        const snapshot = yield* Effect.orDie(chain.getVersion(key, head.value.version));
        return Option.some({ state: fromRow(snapshot, id), version: head.value.version });
      }),
    ).pipe(Effect.catch(fromDriverError));
  });

  const save = Effect.fn(`${aggregate.name}.save`)(function* ({
    id,
    expected,
    state,
  }: Repository.Save<Id, State>) {
    const key = encode(id);
    const row = toRow(state);
    const write: Effect.Effect<ChainWrite, E | ChainConflict, I> = Option.match(expected, {
      onNone: () => chain.create({ id: key, state: row, actor }),
      onSome: (expectedVersion) => chain.update({ id: key, patch: row, actor, expectedVersion }),
    });
    const written = yield* onTransaction(write).pipe(
      Effect.catch(
        (error): Effect.Effect<never, VersionConflict | ConstraintViolated | TransientFailure> =>
          isChainConflict(error) ? Effect.fail(conflict(id)) : fromWriteError(id, error),
      ),
    );
    return written.version;
  });

  return Layer.succeed(aggregate.Repository, aggregate.Repository.of({ load, save }));
};
