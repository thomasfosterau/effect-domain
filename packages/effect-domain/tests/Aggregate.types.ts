import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expectTypeOf } from "vite-plus/test";
import { Aggregate } from "@thomasfosterau/effect-domain";
import type {
  AggregateAlreadyExists,
  AggregateNotFound,
  CrossTenantAccess,
  InstanceArchived,
  StoredStateInvalid,
  TransientFailure,
  VersionConflict,
} from "@thomasfosterau/effect-domain/Errors";
import type { Outbox } from "@thomasfosterau/effect-domain/Outbox";
import type * as Repository from "@thomasfosterau/effect-domain/Repository";
import type { InTransaction } from "@thomasfosterau/effect-domain/Transaction";
import {
  AddMember,
  type AlreadyMember,
  CreateList,
  type EnsureMember,
  ListId,
  type OwnerTaken,
  SharedList,
} from "./fixtures/SharedList.ts";

export const executed = Aggregate.execute(
  SharedList,
  ListId.make("l-1"),
  new AddMember({ userId: "u" }),
);

// The error channel is the handlers' and constraints' rejections plus the
// kernel's own failures; `ConstraintViolated` itself never reaches it.
expectTypeOf<Effect.Error<typeof executed>>().toEqualTypeOf<
  | AlreadyMember
  | OwnerTaken
  | AggregateNotFound
  | AggregateAlreadyExists
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure
>();

// It needs the aggregate's repository, the outbox and an open transaction.
expectTypeOf<Effect.Services<typeof executed>>().toEqualTypeOf<
  Repository.For<"SharedList"> | Outbox | InTransaction
>();

expectTypeOf<Aggregate.CommandOf<typeof SharedList>>().toEqualTypeOf<
  CreateList | AddMember | EnsureMember
>();
expectTypeOf<Aggregate.RejectionOf<typeof SharedList>>().toEqualTypeOf<
  AlreadyMember | OwnerTaken
>();

// @ts-expect-error an id must be the aggregate's own id type
export const unbranded = Aggregate.execute(SharedList, "l-1", new CreateList({ owner: "u" }));

class Unrelated extends Schema.TaggedClass<Unrelated, { readonly brand: unique symbol }>()(
  "Unrelated",
  {},
) {}

// @ts-expect-error a command the aggregate does not handle
export const foreign = Aggregate.execute(SharedList, ListId.make("l-1"), new Unrelated());
