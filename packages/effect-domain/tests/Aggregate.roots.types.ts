import type * as Effect from "effect/Effect";
import { expectTypeOf } from "vite-plus/test";
import { Aggregate, Relationship, type Type } from "@thomasfosterau/effect-domain";
import type {
  AggregateAlreadyExists,
  AggregateNotFound,
  CommandNotApplicable,
  CrossTenantAccess,
  InstanceArchived,
  InvalidRefinement,
  RelationshipOutOfRange,
  StoredStateInvalid,
  TransientFailure,
  VersionConflict,
} from "@thomasfosterau/effect-domain/Errors";
import type * as Repository from "@thomasfosterau/effect-domain/Repository";
import {
  type Audiobook,
  type Book,
  Catalogue,
  Describe,
  type Event,
  type Novel,
  type Recording,
  Seminar,
  type Webinar,
  Work,
  Works,
  type partition,
} from "./fixtures/Works.ts";

// A cross-root type and its subtypes leave the aggregate they were not assigned to.
expectTypeOf<
  Aggregate.MembersOf<
    (typeof partition.ontology.types)[number],
    typeof Work,
    { Seminar: typeof Event }
  >
>().toEqualTypeOf<typeof Work | typeof Book | typeof Novel | typeof Recording | typeof Audiobook>();
expectTypeOf<
  Aggregate.MembersOf<
    (typeof partition.ontology.types)[number],
    typeof Event,
    { Seminar: typeof Event }
  >
>().toEqualTypeOf<typeof Event | typeof Seminar | typeof Webinar>();

expectTypeOf(Works.state.Type).toEqualTypeOf<
  Type.Instance<typeof Work | typeof Book | typeof Novel | typeof Recording | typeof Audiobook>
>();

export const executed = Aggregate.execute(Works, "w-1", new Describe());

// A command declared below the root adds `CommandNotApplicable`; a refinement adds its rejection.
expectTypeOf<Effect.Error<typeof executed>>().toEqualTypeOf<
  | CommandNotApplicable
  | InvalidRefinement
  | AggregateNotFound
  | AggregateAlreadyExists
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure
>();
expectTypeOf<Repository.For<"Work">>().toExtend<Effect.Services<typeof executed>>();

// A type outside the aggregate cannot declare its commands.
// @ts-expect-error Seminar belongs to the Event aggregate.
export const outside = () => Works.on(Seminar);

// An upgrade schema for a rooted aggregate decodes to the same instances.
expectTypeOf(Works.stored.Type).toEqualTypeOf<typeof Works.state.Type>();

// Rejecting out-of-range relationships keeps an aggregate rooted, and adds only the rejection.
const Checked = Relationship.rejectOutOfRange(Catalogue, Work)(Works);
type RejectionOf<A> =
  A extends Aggregate.Rooted<infer _Root, infer _Members, infer _Id, infer _E, infer _C, infer R>
    ? R
    : never;
expectTypeOf(Checked.root).toEqualTypeOf(Works.root);
expectTypeOf<Parameters<typeof Checked.on>>().toEqualTypeOf<Parameters<typeof Works.on>>();
expectTypeOf<RejectionOf<typeof Checked>>().toEqualTypeOf<
  RejectionOf<typeof Works> | RelationshipOutOfRange
>();
