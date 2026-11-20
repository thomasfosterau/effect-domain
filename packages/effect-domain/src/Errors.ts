/**
 * The failures the kernel itself raises. A domain's own rejections are the
 * application's `Schema.TaggedError`s; these sit beside them in
 * {@link Aggregate.execute}'s error channel.
 *
 * @since 0.1.0
 */
import * as Schema from "effect/Schema";

/**
 * An update command named an aggregate instance its repository does not hold.
 *
 * @category errors
 * @since 0.1.0
 */
export class AggregateNotFound extends Schema.TaggedError<
  AggregateNotFound,
  { readonly brand: unique symbol }
>()("AggregateNotFound", { aggregate: Schema.String, id: Schema.String }) {}

/**
 * A creating command named an aggregate instance its repository already holds.
 *
 * @category errors
 * @since 0.1.0
 */
export class AggregateAlreadyExists extends Schema.TaggedError<
  AggregateAlreadyExists,
  { readonly brand: unique symbol }
>()("AggregateAlreadyExists", { aggregate: Schema.String, id: Schema.String }) {}

/**
 * The write lost a race: the instance's version moved between load and save.
 * The whole transaction rolls back; retrying the command re-decides it against
 * the new state.
 *
 * @category errors
 * @since 0.1.0
 */
export class VersionConflict extends Schema.TaggedError<
  VersionConflict,
  { readonly brand: unique symbol }
>()("VersionConflict", {
  aggregate: Schema.String,
  id: Schema.String,
}) {}

/**
 * The backend failed in a way a retry may not repeat: a dropped connection, a
 * serialization failure, a deadlock. Adapters translate their driver's errors
 * into this; anything they cannot classify is a defect.
 *
 * @category errors
 * @since 0.1.0
 */
export class TransientFailure extends Schema.TaggedError<
  TransientFailure,
  { readonly brand: unique symbol }
>()("TransientFailure", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
