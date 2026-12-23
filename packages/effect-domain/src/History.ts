/**
 * An instance's history: the change each version was written by, and the
 * state it held. The kernel hands every save its {@link Change}; a backend
 * that keeps versions fills the {@link History} port, and
 * `Aggregate.revert` decides from a past state read through it (`HISTORY-001`).
 *
 * @since 0.2.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  type CrossTenantAccess,
  InvalidRefinement,
  type StoredStateInvalid,
  type TransientFailure,
} from "./Errors.ts";
import * as FieldRole from "./FieldRole.ts";
import type * as Repository from "./Repository.ts";
import type { InTransaction } from "./Transaction.ts";
import type * as Type from "./Type.ts";

/**
 * What a change did to its instance. `archive` and `restore` are the changes
 * `Archive.Archive` and `Archive.Restore` make; every other accepted command
 * on an existing instance is an `update`.
 *
 * @category models
 * @since 0.2.0
 */
export const Action = Schema.Literals(["create", "update", "archive", "restore"]);

/**
 * The type of {@link Action}.
 *
 * @category models
 * @since 0.2.0
 */
export type Action = typeof Action.Type;

/**
 * What the caller says about a change, beyond its command: supplied with
 * {@link withDetails}, kept in the history and never seen by a handler.
 *
 * @category models
 * @since 0.2.0
 */
export interface Details {
  /** Why the change was made. */
  readonly note: Option.Option<string>;
  /** Whether a reader of the history may skip it. */
  readonly minor: boolean;
  /** The id of the actor who proposed a change another actor made. */
  readonly proposedBy: Option.Option<string>;
}

/**
 * The details of a change nobody described.
 *
 * @category constants
 * @since 0.2.0
 */
export const noDetails: Details = {
  note: Option.none(),
  minor: false,
  proposedBy: Option.none(),
};

/**
 * One accepted change: what it did, when, by whom, and what the caller said
 * about it.
 *
 * @category models
 * @since 0.2.0
 */
export interface Change {
  readonly action: Action;
  readonly at: DateTime.Utc;
  /** `Audit.CurrentActor`'s id, or `none` without one. */
  readonly actor: Option.Option<string>;
  readonly details: Details;
}

/**
 * One version in an instance's history, and the change that wrote it.
 *
 * @category models
 * @since 0.2.0
 */
export interface Entry {
  readonly version: Repository.Version;
  readonly change: Change;
}

/**
 * A version with the state it held.
 *
 * @category models
 * @since 0.2.0
 */
export interface Past<out State> extends Entry {
  readonly state: State;
}

/**
 * Which part of a history to list.
 *
 * @category models
 * @since 0.2.0
 */
export interface Window {
  /** Only versions below this one: the last version of the previous page. */
  readonly before?: Repository.Version;
  /** The most entries to return. */
  readonly limit: number;
}

/**
 * The history port for one aggregate, filled by a backend that keeps every
 * version. A backend that keeps only the current state (`SqlRepository`)
 * provides none.
 *
 * - `entries` lists the versions of an instance, newest first; an instance
 *   the repository does not hold has none.
 * - `at` reads one version, or `none` when the instance has no such version
 *   or its state is no longer held in full. It decodes the state with the
 *   aggregate's `stored` schema, failing `StoredStateInvalid`.
 *
 * Both pass what they read through `Aggregate.scopeLoaded` (`TENANT-001`)
 * and run inside the caller's transaction.
 *
 * @category models
 * @since 0.2.0
 */
export interface History<in Id, out State> {
  readonly entries: (
    id: Id,
    window: Window,
  ) => Effect.Effect<
    ReadonlyArray<Entry>,
    CrossTenantAccess | StoredStateInvalid | TransientFailure,
    InTransaction
  >;
  readonly at: (
    id: Id,
    version: Repository.Version,
  ) => Effect.Effect<
    Option.Option<Past<State>>,
    CrossTenantAccess | StoredStateInvalid | TransientFailure,
    InTransaction
  >;
}

/**
 * The context identifier of the history of the aggregate named `Name` (see
 * `Aggregate.History`).
 *
 * @category models
 * @since 0.2.0
 */
export interface For<in out Name extends string> {
  readonly history: Name;
}

/**
 * The {@link Details} of the changes made in scope. Without it, a change
 * carries {@link noDetails}.
 *
 * @category services
 * @since 0.2.0
 */
export class CurrentDetails extends Context.Service<CurrentDetails, Details>()(
  "effect-domain/CurrentDetails",
) {}

/**
 * Run `effect` with `details` on every change it makes; what is left out is
 * as in {@link noDetails}.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, History, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Option from "effect/Option"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * class Count extends Schema.TaggedClass<Count>()("Count", {}) {}
 * const Counter = Aggregate.make("Counter", { id: Schema.String, state: Schema.Finite, events: [] })
 *   .handles(Count, (n) => Effect.succeed(Decision.accept(n + 1)))
 *
 * const program = Transaction.atomically(
 *   Effect.gen(function* () {
 *     yield* Aggregate.execute(Counter, "c-1", new Count()).pipe(
 *       History.withDetails({ note: "Recount" }),
 *     )
 *     const history = yield* Counter.History
 *     return yield* history.entries("c-1", { limit: 1 })
 *   }),
 * )
 * const backend = Testing.repository(Counter, { given: [["c-1", 0]] }).pipe(
 *   Layer.provideMerge(Testing.layer),
 * )
 * const [latest] = Effect.runSync(program.pipe(Effect.provide(backend)))
 * deepStrictEqual(latest?.change.details.note, Option.some("Recount"))
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export const withDetails: {
  (
    details: DetailsInput,
  ): <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, Exclude<R, CurrentDetails>>;
  <A, E, R>(
    effect: Effect.Effect<A, E, R>,
    details: DetailsInput,
  ): Effect.Effect<A, E, Exclude<R, CurrentDetails>>;
} = dual(2, <A, E, R>(effect: Effect.Effect<A, E, R>, details: DetailsInput) =>
  Effect.provideService(effect, CurrentDetails, {
    note: Option.fromUndefinedOr(details.note),
    minor: details.minor ?? false,
    proposedBy: Option.fromUndefinedOr(details.proposedBy),
  }),
);

/**
 * What {@link withDetails} takes.
 *
 * @category models
 * @since 0.2.0
 */
export interface DetailsInput {
  readonly note?: string;
  readonly minor?: boolean;
  readonly proposedBy?: string;
}

/**
 * `current` with the content of `past`, an earlier version of the same
 * instance: what the `decide` of an `Aggregate.revert` usually accepts. It
 * takes the past version's fields, open statements and localisation, and
 * keeps the current instance type, the fields only that type declares, and
 * every kernel-managed and write-once field (`FIELD-001`, `FIELD-002`). Fails
 * `InvalidRefinement` when the instance was refined since and a past value is
 * not valid for the type it has now (`TYPE-001`).
 *
 * @example
 * ```ts
 * import { Aggregate, History, Ontology, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Work = Type.make("Work", { fields: { title: Schema.String } })
 * const Book = Type.make("Book", { supertypes: [Work], fields: { isbn: Schema.String } })
 * const Works = Aggregate.forRoot(Work, {
 *   partition: Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] }),
 *   id: Schema.String,
 *   events: [],
 * })
 *
 * const past = Type.of(Work, { title: "Emma" })
 * const current = Type.of(Book, { title: "Emmma", isbn: "1" })
 * const reverted = Effect.runSync(History.reapply(Works, current, past))
 * deepStrictEqual(reverted, Type.of(Book, { title: "Emma", isbn: "1" }))
 * ```
 *
 * @category combinators
 * @since 0.2.0
 */
export function reapply<State extends Type.Instance<Type.Any>>(
  aggregate: { readonly instanceType: Option.Option<(state: State) => Type.Any> },
  current: State,
  past: State,
): Effect.Effect<State, InvalidRefinement>;
export function reapply(
  aggregate: {
    readonly instanceType: Option.Option<(state: Type.Instance<Type.Any>) => Type.Any>;
  },
  current: Type.Instance<Type.Any>,
  past: Type.Instance<Type.Any>,
): Effect.Effect<Type.Instance<Type.Any>, InvalidRefinement> {
  return Option.match(aggregate.instanceType, {
    onNone: () => Effect.succeed(past),
    onSome: (typeOf) => {
      const type = typeOf(current);
      const pastType = typeOf(past);
      const fixed = (field: string) =>
        !Record.has(pastType.fields, field) ||
        Array.some(["managed", "writeOnce"] as const, (role) =>
          Array.contains(FieldRole.fieldsWith(type, role), field),
        );
      const fields = {
        ...Record.filter(current.fields, (_, field) => fixed(field)),
        ...Record.filter(past.fields, (_, field) => !fixed(field)),
      };
      const { localisation: _, ...kept } = current;
      return Effect.gen(function* () {
        const valid = yield* Schema.decodeEffect(Schema.toType(type.schema))(fields).pipe(
          Effect.mapError(
            (issue) =>
              new InvalidRefinement({ from: past.type, to: type.name, message: issue.message }),
          ),
        );

        return {
          ...kept,
          fields: valid,
          statements: past.statements,
          ...(past.localisation !== undefined && { localisation: past.localisation }),
        };
      });
    },
  });
}
