/**
 * One instance of a hosted aggregate between Alchemy's kernel and its
 * repository: the state each holds it in, and the stamps, tenant and archive
 * checks of a type's instance, which Alchemy knows nothing of (`STAMP-001`,
 * `TENANT-001`, `ARCHIVE-001`).
 */
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { Aggregate, Tagged } from "../../Aggregate.ts";
import { CrossTenantAccess, InvalidRefinement } from "../../Errors.ts";
import type * as Repository from "../../Repository.ts";
import * as Stamp from "../../Stamp.ts";
import * as Type from "../../Type.ts";

/** A kernel aggregate, with its types erased. */
export type Erased = Aggregate<string, string, unknown, Tagged, Tagged, unknown>;

/** The version a caller of `DomainPlatform.expecting` saw. */
export const Expected = Context.Reference<Option.Option<Repository.Version>>(
  "effect-domain/DomainPlatform/Expected",
  { defaultValue: Option.none },
);

/** A state Alchemy's kernel holds, whose type is erased. */
type AlchemyState = AlchemyAggregate.AnyDefinition["initial"];

/** How a repository's state and Alchemy's stand for one another. */
export interface Bridge {
  readonly toAlchemy: (state: unknown) => AlchemyState;
  /** `none` for an aggregate over a root type that has no instance yet. */
  readonly fromAlchemy: (state: unknown) => Option.Option<unknown>;
}

const plain: Bridge = { toAlchemy: (state) => state, fromAlchemy: Option.some };
const rooted: Bridge = {
  toAlchemy: Option.some,
  fromAlchemy: (state) => (Option.isOption(state) ? state : Option.none()),
};

/**
 * The bridge between `definition`'s state and `aggregate`'s, asked for by schema, as
 * `onConstraint` makes a new aggregate of the same ones. `none` when the two are
 * not the same aggregate.
 */
export const bridgeOf = (
  aggregate: Erased,
  definition: AlchemyAggregate.AnyDefinition,
): Option.Option<Bridge> => {
  const { state } = definition;
  if (Option.isNone(aggregate.instanceType)) {
    return aggregate.state === state ? Option.some(plain) : Option.none();
  }
  return Predicate.hasProperty(state, "value") && state.value === aggregate.state
    ? Option.some(rooted)
    : Option.none();
};

/** The schemas directly inside `schema`: an option's value, a union's members, a struct's fields. */
const inside = (schema: Schema.Top): ReadonlyArray<readonly [string, Schema.Top]> => {
  // SAFETY: Effect's `Option`, `Union` and `Struct` schemas hold these under these names.
  const { value, members, fields } = schema as Partial<{
    readonly value: Schema.Top;
    readonly members: ReadonlyArray<Schema.Top>;
    readonly fields: Record.ReadonlyRecord<string, Schema.Top>;
  }>;
  return [
    ...(Schema.isSchema(value) ? [["value", value] as const] : []),
    ...Array.map(members ?? [], (member) => ["member", member] as const),
    ...Record.toEntries(fields ?? {}),
  ];
};

/** The stamped fields of a state that is not a type's instance, which nothing would fill. */
export const strayStamps = (state: Schema.Top): ReadonlyArray<string> =>
  Array.dedupe(
    Array.flatMap(inside(state), ([name, each]) =>
      Option.isSome(Stamp.kindOf(each)) ? [name] : strayStamps(each),
    ),
  );

/** Whether `state` is archived, so that only what restores it may change it. */
export const isArchived =
  ({ concerns }: Erased) =>
  (state: unknown): boolean =>
    Option.exists(concerns, (each) => each.isArchived(state));

/** What going from `previous` to `next` did to the archive stamp. */
export const archivingOf = (
  aggregate: Erased,
  previous: Option.Option<unknown>,
  next: unknown,
): Stamp.Commit["archiving"] => {
  const before = Option.exists(previous, isArchived(aggregate));
  const after = isArchived(aggregate)(next);
  return before === after ? "keep" : after ? "archive" : "restore";
};

/**
 * `next` as it is saved: stamped for `commit`, whatever `evolve` left in a
 * stamped field. Fails when a tenant-scoped instance is created with no tenant,
 * and dies when `evolve` moved an instance to a type that is not below its own
 * (`TYPE-001`).
 */
export const stamp = (
  aggregate: Erased,
  id: string,
  next: unknown,
  previous: Option.Option<unknown>,
  commit: Stamp.Commit,
): Effect.Effect<unknown, CrossTenantAccess> =>
  Effect.gen(function* () {
    if (Option.isNone(aggregate.concerns)) {
      return next;
    }
    const moved = Option.filter(
      Option.zipWith(aggregate.instanceType, previous, (typeOf, before) => ({
        from: typeOf(before),
        to: typeOf(next),
      })),
      ({ from, to }) => !Type.isSubtypeOf(to, from),
    );
    if (Option.isSome(moved)) {
      const { from, to } = moved.value;
      return yield* Effect.die(
        new InvalidRefinement({
          from: from.name,
          to: to.name,
          message: `an event moved ${aggregate.name}/${id} to a type that is not a subtype of its own`,
        }),
      );
    }
    return yield* Effect.mapError(
      Effect.fromOption(aggregate.concerns.value.stamp(next, previous, commit)),
      () => new CrossTenantAccess({ aggregate: aggregate.name, id }),
    );
  });
