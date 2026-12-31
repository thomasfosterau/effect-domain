/**
 * The failures the kernel itself raises. A domain's own rejections are the
 * application's `Schema.TaggedError`s; these sit beside them in
 * {@link Aggregate.send}'s error channel.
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
 * translate their driver's classified errors into this. `Aggregate.send`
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
 * A type, ontology or aggregate declaration is malformed: a supertype cycle, a
 * field two supertypes declare with different schemas, a field redeclared
 * without a role it inherits, a duplicate type name,
 * a supertype missing from the ontology, a malformed correspondence
 * (`TYPE-003`), a type reaching two aggregate roots without being assigned to
 * one, a command declared on a type outside its aggregate, or a relationship
 * whose range is missing, which narrows its inherited relationship wrongly,
 * or whose inverse clashes with another name on a type in its range
 * (`REL-002`). Thrown when the declaration is built, at module load, since no
 * Effect runtime exists yet.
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

/**
 * A command reached an instance whose instance type is outside the extent of
 * every type that declares a handler for it: a command declared on `Book`
 * sent to an instance that is only a `Work`. Nothing is written.
 *
 * @category errors
 * @since 0.1.0
 */
export class CommandNotApplicable extends Schema.TaggedError<
  CommandNotApplicable,
  { readonly brand: unique symbol }
>()("CommandNotApplicable", {
  aggregate: Schema.String,
  id: Schema.String,
  /** The command's tag. */
  command: Schema.String,
  /** The instance's instance type. */
  type: Schema.String,
}) {}

/**
 * A command input or payload broke a field role (`FIELD-001`, `FIELD-002`): it
 * carried a kernel-managed field, or changed a write-once one after create.
 * Raised as the handler's rejection, so the command writes nothing.
 *
 * @category errors
 * @since 0.1.0
 */
export class FieldRoleViolated extends Schema.TaggedError<
  FieldRoleViolated,
  { readonly brand: unique symbol }
>()("FieldRoleViolated", {
  type: Schema.String,
  field: Schema.String,
  role: Schema.Literals(["managed", "sensitive", "writeOnce"]),
  message: Schema.String,
}) {}

/**
 * A command left a relationship naming a target that does not exist, or one
 * whose instance type is outside the relationship's range (`REL-001`). The
 * backend reports it at commit as a constraint violation, and
 * `Relationship.rejectOutOfRange` declares this rejection for it.
 *
 * @category errors
 * @since 0.1.0
 */
export class RelationshipOutOfRange extends Schema.TaggedError<
  RelationshipOutOfRange,
  { readonly brand: unique symbol }
>()("RelationshipOutOfRange", {
  aggregate: Schema.String,
  /** The subject's encoded id. */
  id: Schema.String,
  /** The relationship's constraint name, `<domain>.<field>`. */
  relationship: Schema.String,
  /** The range type's name. */
  range: Schema.String,
  /** The backend's description of the offending target, when it gives one. */
  detail: Schema.Option(Schema.String),
}) {}

/**
 * A command, load or read reached an instance of a tenant-scoped type outside
 * the current tenant, or ran with no tenant in scope (`TENANT-001`). Nothing
 * is decided, saved or returned. `aggregate` names the aggregate, the read
 * or the idempotency store; `id` is the instance's encoded id, empty for a
 * read or store.
 *
 * @category errors
 * @since 0.1.0
 */
export class CrossTenantAccess extends Schema.TaggedError<
  CrossTenantAccess,
  { readonly brand: unique symbol }
>()("CrossTenantAccess", { aggregate: Schema.String, id: Schema.String }) {}

/**
 * A request replayed an idempotency key whose stored result answered a
 * different request (`IDEM-001`). Nothing runs and nothing is replayed; the
 * client reuses a key only to retry the same request.
 *
 * @category errors
 * @since 0.1.0
 */
export class IdempotencyConflict extends Schema.TaggedError<
  IdempotencyConflict,
  { readonly brand: unique symbol }
>()("IdempotencyConflict", { storeId: Schema.String, key: Schema.String }) {}

/**
 * A command other than `Archive.Archive` or `Archive.Restore` reached an
 * archived instance (`ARCHIVE-001`). Restore it first.
 *
 * @category errors
 * @since 0.1.0
 */
export class InstanceArchived extends Schema.TaggedError<
  InstanceArchived,
  { readonly brand: unique symbol }
>()("InstanceArchived", {
  aggregate: Schema.String,
  id: Schema.String,
  command: Schema.String,
}) {}

/**
 * A locale an instance doesn't carry: a translation named it as its source.
 * Experimental, with the `Locale` module.
 *
 * @category errors
 * @since 0.1.0
 */
export class UnknownLocale extends Schema.TaggedError<
  UnknownLocale,
  { readonly brand: unique symbol }
>()("UnknownLocale", {
  type: Schema.String,
  locale: Schema.String,
  message: Schema.String,
}) {}

/**
 * A stored instance no longer decodes under its aggregate's `stored` schema
 * (by default its state schema): the state schema changed in a way the
 * stored row doesn't satisfy, and no upgrade in `stored` covers it. `load`
 * fails with it rather than dying, so a caller sees which instance needs a
 * data migration or an upgrade. `message` is the formatted schema issue and
 * `cause` the `SchemaError`, whose `issue` holds it structured.
 *
 * @category errors
 * @since 0.1.0
 */
export class StoredStateInvalid extends Schema.TaggedError<
  StoredStateInvalid,
  { readonly brand: unique symbol }
>()("StoredStateInvalid", {
  aggregate: Schema.String,
  /** The instance's encoded id. */
  id: Schema.String,
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

/**
 * A property statement broke its property's declaration: its value is not
 * of the property's datatype, its subject is outside the property's domain,
 * or its entity value is outside the property's range; or a type reifies the
 * property, so its statements belong to that type. `Statement.check`
 * fails with it; an adapter runs that check at commit, so nothing is written.
 *
 * @category errors
 * @since 0.2.0
 */
export class PropertyViolation extends Schema.TaggedError<
  PropertyViolation,
  { readonly brand: unique symbol }
>()("PropertyViolation", {
  /** The property's IRI. */
  property: Schema.String,
  reason: Schema.Literals(["property", "reified", "datatype", "domain", "range"]),
  message: Schema.String,
}) {}

/**
 * A command gave an instance an external identifier (a scheme and value)
 * another instance already holds. The backend reports it at commit as a
 * violation of `Identifiers.constraint`, and `Identifiers.rejectTaken`
 * declares this rejection for it, so nothing is written.
 *
 * @category errors
 * @since 0.2.0
 */
export class IdentifierTaken extends Schema.TaggedError<
  IdentifierTaken,
  { readonly brand: unique symbol }
>()("IdentifierTaken", {
  aggregate: Schema.String,
  /** The instance's encoded id. */
  id: Schema.String,
  /** The backend's description of the offending identifier, when it gives one. */
  detail: Schema.Option(Schema.String),
}) {}

/**
 * The caller made its change against a version that is no longer the current
 * one: the `expected` version it passed to `Aggregate.send` or
 * `Aggregate.revert` is not `actual`. Nothing is decided or written. Unlike
 * {@link VersionConflict}, a race between two writers, retrying cannot help:
 * the caller has to look at the current state first.
 *
 * @category errors
 * @since 0.2.0
 */
export class StaleVersion extends Schema.TaggedError<
  StaleVersion,
  { readonly brand: unique symbol }
>()("StaleVersion", {
  aggregate: Schema.String,
  id: Schema.String,
  expected: Schema.BigInt,
  actual: Schema.BigInt,
}) {}

/**
 * `Aggregate.revert` named a version the instance's history does not hold in
 * full. Nothing is written.
 *
 * @category errors
 * @since 0.2.0
 */
export class VersionNotFound extends Schema.TaggedError<
  VersionNotFound,
  { readonly brand: unique symbol }
>()("VersionNotFound", {
  aggregate: Schema.String,
  id: Schema.String,
  version: Schema.BigInt,
}) {}

/**
 * A model asks for something the experimental `DomainPlatform` does not host
 * yet, or was given without what it needs. A defect while the model's Layer
 * is built, so a deploy fails rather than a later command.
 *
 * @category errors
 * @since 0.3.0
 */
export class ModelNotHostable extends Schema.TaggedError<
  ModelNotHostable,
  { readonly brand: unique symbol }
>()("ModelNotHostable", {
  model: Schema.String,
  message: Schema.String,
}) {}

/**
 * A command would have left an instance in a state one of its invariants
 * forbids, or taken a step one of its transitions forbids (`RULE-001`). It is
 * a defect, as `decide` should have refused the command with a rejection, and
 * nothing the command wrote survives (`TX-001`).
 *
 * @category errors
 * @since 0.3.0
 */
export class RuleBroken extends Schema.TaggedError<RuleBroken, { readonly brand: unique symbol }>()(
  "RuleBroken",
  {
    /** The aggregate or decision that declares the rule. */
    declaredBy: Schema.String,
    /** The instance's stream, or every stream a decision read. */
    streams: Schema.Array(Schema.String),
    kind: Schema.Literals(["invariant", "transition"]),
    rule: Schema.String,
  },
) {}
