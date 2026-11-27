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

/**
 * The write broke a constraint the backend enforces, other than the version
 * key: a unique slug, a foreign key to a missing parent, a check. Adapters
 * translate their driver's classified errors into this. `Aggregate.execute`
 * turns it into the rejection the aggregate declares for `constraint` with
 * `Aggregate.onConstraint`; an undeclared constraint is a defect.
 *
 * @category errors
 * @since 0.1.0
 */
export class ConstraintViolated extends Schema.TaggedError<
  ConstraintViolated,
  { readonly brand: unique symbol }
>()("ConstraintViolated", {
  aggregate: Schema.String,
  id: Schema.String,
  /** The constraint's name, as the backend reports it. */
  constraint: Schema.String,
  /** The table the constraint is on, when the backend says. */
  table: Schema.Option(Schema.String),
  /** The backend's description of the offending values, when it gives one. */
  detail: Schema.Option(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * A type or ontology declaration is malformed: a supertype cycle, a field two
 * supertypes declare with different schemas, a duplicate type name, a
 * supertype missing from the ontology, or a malformed correspondence
 * (`TYPE-003`). Thrown when the declaration is built,
 * at module load, since no Effect runtime exists yet.
 *
 * @category errors
 * @since 0.1.0
 */
export class DeclarationError extends Schema.TaggedError<
  DeclarationError,
  { readonly brand: unique symbol }
>()("DeclarationError", { type: Schema.String, message: Schema.String }) {}

/**
 * A refinement named a type that is not strictly below the instance's
 * instance type, or left the instance without a valid value for a field the
 * new type declares (`TYPE-001`). Refinement moves only downward.
 *
 * @category errors
 * @since 0.1.0
 */
export class InvalidRefinement extends Schema.TaggedError<
  InvalidRefinement,
  { readonly brand: unique symbol }
>()("InvalidRefinement", { from: Schema.String, to: Schema.String, message: Schema.String }) {}
