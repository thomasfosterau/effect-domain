/**
 * An in-memory backend for every port, for stories and for adapters' parity
 * suites. It honours the `Transaction` contract: one writer at a time, and a
 * failed transaction (or nested savepoint) restores what it changed.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Eq from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { Aggregate, Tagged } from "./Aggregate.ts";
import { ConstraintViolated, VersionConflict } from "./Errors.ts";
import { Outbox, type Entry } from "./Outbox.ts";
import * as Repository from "./Repository.ts";
import { InTransaction, Transaction } from "./Transaction.ts";

/** Something a transaction must restore on failure: taking a snapshot yields its restore. */
type Participant = Effect.Effect<Effect.Effect<void>>;

const snapshotOf = <A>(ref: Ref.Ref<A>): Participant =>
  Effect.map(Ref.get(ref), (saved) => Ref.set(ref, saved));

/**
 * The shared state behind {@link layer}: the outbox entries recorded so far
 * and the participants a transaction snapshots.
 *
 * @category services
 * @since 0.1.0
 */
export class MemoryBackend extends Context.Service<
  MemoryBackend,
  {
    readonly outbox: Ref.Ref<ReadonlyArray<Entry>>;
    readonly register: (participant: Participant) => Effect.Effect<void>;
  }
>()("effect-domain/Testing/MemoryBackend") {}

/**
 * `Transaction`, `Outbox` and the {@link MemoryBackend} that repositories
 * built by {@link repository} register with.
 *
 * @category layers
 * @since 0.1.0
 */
export const layer: Layer.Layer<Transaction | Outbox | MemoryBackend> = Layer.effectContext(
  Effect.gen(function* () {
    const outbox = yield* Ref.make<ReadonlyArray<Entry>>([]);
    const participants = yield* Ref.make<ReadonlyArray<Participant>>([snapshotOf(outbox)]);
    const writer = yield* Semaphore.make(1);

    const run = Effect.fnUntraced(function* <A, E, R>(work: Effect.Effect<A, E, R>) {
      const restores = yield* Effect.flatMap(Ref.get(participants), (all) =>
        Effect.all(all, { concurrency: 1 }),
      );
      return yield* work.pipe(
        Effect.provideService(InTransaction, { backend: "memory" }),
        Effect.onError(() => Effect.all(restores, { concurrency: 1, discard: true })),
      );
    });

    return Context.make(
      MemoryBackend,
      MemoryBackend.of({
        outbox,
        register: (participant) => Ref.update(participants, (all) => [...all, participant]),
      }),
    ).pipe(
      Context.add(
        Transaction,
        Transaction.of({
          atomically: (work) =>
            Effect.flatMap(Effect.serviceOption(InTransaction), (open) =>
              Option.isSome(open) ? run(work) : Semaphore.withPermit(writer, run(work)),
            ),
        }),
      ),
      Context.add(
        Outbox,
        Outbox.of({ record: (entry) => Ref.update(outbox, (entries) => [...entries, entry]) }),
      ),
    );
  }),
);

/**
 * How {@link repository} seeds and constrains its instances.
 *
 * @category models
 * @since 0.1.0
 */
export interface RepositoryOptions<Id, State> {
  /** Instances already present, each at version `0n`. */
  readonly given?: Iterable<readonly [Id, State]>;
  /**
   * Unique constraints to simulate, by constraint name: the state fields each
   * covers. A save whose values for those fields equal another instance's
   * fails `ConstraintViolated`, as a database's unique index would.
   */
  readonly unique?: R.ReadonlyRecord<string, ReadonlyArray<keyof State>>;
}

/**
 * An in-memory repository for `aggregate`, keyed by the encoded id. It
 * honours the `Repository` contract: `VersionConflict` for a moved version,
 * and `ConstraintViolated` for a simulated unique constraint.
 *
 * @category layers
 * @since 0.1.0
 */
export const repository = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  options: RepositoryOptions<Id, State> = {},
): Layer.Layer<Repository.For<Name>, never, MemoryBackend> => {
  const encode = Schema.encodeSync(aggregate.id);
  const initial = HashMap.fromIterable(
    Array.from(options.given ?? [], ([id, state]) => [
      encode(id),
      { state, version: Repository.initialVersion },
    ]),
  );
  return Layer.effect(
    aggregate.Repository,
    Effect.gen(function* () {
      const rows = yield* Ref.make<HashMap.HashMap<string, Repository.Loaded<State>>>(initial);
      const memory = yield* MemoryBackend;
      yield* memory.register(snapshotOf(rows));

      const load = (id: Id) => Effect.map(Ref.get(rows), HashMap.get(encode(id)));

      /** The first simulated unique constraint `state` shares with another instance. */
      const violated = (key: string, state: State) =>
        Effect.map(Ref.get(rows), (all) =>
          Arr.findFirst(R.toEntries(options.unique ?? {}), ([, fields]) =>
            HashMap.some(
              all,
              (other, otherKey) =>
                otherKey !== key &&
                Arr.every(fields, (field) => Eq.equals(other.state[field], state[field])),
            ),
          ),
        );

      return aggregate.Repository.of({
        load,
        save: Effect.fn("Testing.repository.save")(function* ({ id, expected, state }) {
          const key = encode(id);
          const stored = Option.map(yield* load(id), (loaded) => loaded.version);
          const matches = Option.match(expected, {
            onNone: () => Option.isNone(stored),
            onSome: (version) => Option.contains(stored, version),
          });
          if (!matches) {
            return yield* new VersionConflict({ aggregate: aggregate.name, id: key });
          }
          const constraint = yield* violated(key, state);
          if (Option.isSome(constraint)) {
            const [name, fields] = constraint.value;
            return yield* new ConstraintViolated({
              aggregate: aggregate.name,
              id: key,
              constraint: name,
              table: Option.none(),
              detail: Option.some(`Key (${fields.map(String).join(", ")}) already exists.`),
            });
          }
          const version = Option.match(expected, {
            onNone: () => Repository.initialVersion,
            onSome: (previous) => previous + 1n,
          });
          yield* Ref.update(rows, HashMap.set(key, { state, version }));
          return version;
        }),
      });
    }),
  );
};

/**
 * Every outbox entry committed (or not yet rolled back) so far, oldest first.
 *
 * @category accessors
 * @since 0.1.0
 */
export const recorded: Effect.Effect<
  ReadonlyArray<Entry>,
  never,
  MemoryBackend
> = MemoryBackend.use((memory) => Ref.get(memory.outbox));
