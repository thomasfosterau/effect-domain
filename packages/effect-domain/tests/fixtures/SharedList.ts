import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Aggregate, Decision } from "@thomasfosterau/effect-domain";

export const ListId = Schema.String.pipe(Schema.brand("ListId"));
export type ListId = typeof ListId.Type;

export class ListCreated extends Schema.TaggedClass<
  ListCreated,
  { readonly brand: unique symbol }
>()("ListCreated", {
  listId: ListId,
  owner: Schema.String,
}) {}

export class MemberAdded extends Schema.TaggedClass<
  MemberAdded,
  { readonly brand: unique symbol }
>()("MemberAdded", {
  listId: ListId,
  userId: Schema.String,
}) {}

export class CreateList extends Schema.TaggedClass<CreateList, { readonly brand: unique symbol }>()(
  "CreateList",
  {
    owner: Schema.String,
  },
) {}

export class AddMember extends Schema.TaggedClass<AddMember, { readonly brand: unique symbol }>()(
  "AddMember",
  {
    userId: Schema.String,
  },
) {}

/** Adding a member twice is a no-op rather than a rejection. */
export class EnsureMember extends Schema.TaggedClass<
  EnsureMember,
  { readonly brand: unique symbol }
>()("EnsureMember", {
  userId: Schema.String,
}) {}

export class AlreadyMember extends Schema.TaggedError<
  AlreadyMember,
  { readonly brand: unique symbol }
>()("AlreadyMember", {
  userId: Schema.String,
}) {}

/** Each owner has one list, which the database enforces with a unique index. */
export class OwnerTaken extends Schema.TaggedError<OwnerTaken, { readonly brand: unique symbol }>()(
  "OwnerTaken",
  {
    owner: Schema.String,
  },
) {}

export const ownerKey = "shared_list_owner_key";

export const ListState = Schema.Struct({
  owner: Schema.String,
  members: Schema.Array(Schema.String),
});
export type ListState = typeof ListState.Type;

export const SharedList = Aggregate.make("SharedList", {
  id: ListId,
  state: ListState,
  events: [ListCreated, MemberAdded],
})
  .creates(CreateList, ({ owner }, { id }) =>
    Effect.succeed(
      Decision.accept({ owner, members: [owner] }, [new ListCreated({ listId: id, owner })]),
    ),
  )
  .handles(AddMember, (state, { userId }, { id }) =>
    state.members.includes(userId)
      ? Effect.fail(new AlreadyMember({ userId }))
      : Effect.succeed(
          Decision.accept({ ...state, members: [...state.members, userId] }, [
            new MemberAdded({ listId: id, userId }),
          ]),
        ),
  )
  .handles(EnsureMember, (state, { userId }) =>
    Effect.succeed(
      state.members.includes(userId)
        ? Decision.unchanged
        : Decision.accept({ ...state, members: [...state.members, userId] }),
    ),
  )
  .onConstraint(ownerKey, (_violation, { state }) => new OwnerTaken({ owner: state.owner }));
