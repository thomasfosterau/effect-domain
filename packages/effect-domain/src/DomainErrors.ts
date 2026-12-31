/**
 * The kernel's failures as Alchemy Domain rejections, for a `Domain.Command` to
 * list in `rejects`: the same tags and fields as in `Errors`, so a caller that
 * matches on a tag handles both. Experimental. It imports Alchemy, an optional
 * peer, so it is a subpath only.
 *
 * @since 0.3.0
 */
import * as Rejection from "@alchemy.run/domain/Rejection";
import * as Struct from "effect/Struct";
import * as Errors from "./Errors.ts";

/**
 * A command on an existing instance named one that does not exist. `DomainOntology`'s
 * `handles` returns it.
 *
 * @category errors
 * @since 0.3.0
 */
export class AggregateNotFound extends Rejection.make(
  "AggregateNotFound",
  Struct.omit(Errors.AggregateNotFound.fields, ["_tag"]),
) {}

/**
 * A creating command named an instance that exists. `DomainOntology`'s `creates`
 * returns it.
 *
 * @category errors
 * @since 0.3.0
 */
export class AggregateAlreadyExists extends Rejection.make(
  "AggregateAlreadyExists",
  Struct.omit(Errors.AggregateAlreadyExists.fields, ["_tag"]),
) {}

/**
 * A command reached an instance whose type no handler for it accepts.
 *
 * @category errors
 * @since 0.3.0
 */
export class CommandNotApplicable extends Rejection.make(
  "CommandNotApplicable",
  Struct.omit(Errors.CommandNotApplicable.fields, ["_tag"]),
) {}

/**
 * A refinement named a type that is not strictly below the instance's, or left it
 * without a valid value for a field of that type (`TYPE-001`).
 *
 * @category errors
 * @since 0.3.0
 */
export class InvalidRefinement extends Rejection.make(
  "InvalidRefinement",
  Struct.omit(Errors.InvalidRefinement.fields, ["_tag"]),
) {}

/**
 * A command carried a kernel-managed field, or changed a write-once one
 * (`FIELD-001`, `FIELD-002`).
 *
 * @category errors
 * @since 0.3.0
 */
export class FieldRoleViolated extends Rejection.make(
  "FieldRoleViolated",
  Struct.omit(Errors.FieldRoleViolated.fields, ["_tag"]),
) {}

/**
 * A command left a relationship naming a target that does not exist or is outside
 * its range (`REL-001`), which only the database can tell.
 *
 * @category errors
 * @since 0.3.0
 */
export class RelationshipOutOfRange extends Rejection.make(
  "RelationshipOutOfRange",
  Struct.omit(Errors.RelationshipOutOfRange.fields, ["_tag"]),
) {}

/**
 * A command reached an instance of another tenant, or ran with no tenant in scope
 * (`TENANT-001`). `DomainPlatform` refuses a command that lists it with it, and
 * dies when the command does not.
 *
 * @category errors
 * @since 0.3.0
 */
export class CrossTenantAccess extends Rejection.make(
  "CrossTenantAccess",
  Struct.omit(Errors.CrossTenantAccess.fields, ["_tag"]),
) {}

/**
 * A command other than one that archives or restores reached an archived instance
 * (`ARCHIVE-001`). `DomainPlatform` refuses a command that lists it with it, and
 * dies when the command does not.
 *
 * @category errors
 * @since 0.3.0
 */
export class InstanceArchived extends Rejection.make(
  "InstanceArchived",
  Struct.omit(Errors.InstanceArchived.fields, ["_tag"]),
) {}

/**
 * An open statement broke its property's declaration.
 *
 * @category errors
 * @since 0.3.0
 */
export class PropertyViolation extends Rejection.make(
  "PropertyViolation",
  Struct.omit(Errors.PropertyViolation.fields, ["_tag"]),
) {}

/**
 * A command gave an instance an external identifier another one holds.
 *
 * @category errors
 * @since 0.3.0
 */
export class IdentifierTaken extends Rejection.make(
  "IdentifierTaken",
  Struct.omit(Errors.IdentifierTaken.fields, ["_tag"]),
) {}

/**
 * The caller made its change against a version that is no longer the current one
 * (`HISTORY-002`).
 *
 * @category errors
 * @since 0.3.0
 */
export class StaleVersion extends Rejection.make(
  "StaleVersion",
  Struct.omit(Errors.StaleVersion.fields, ["_tag"]),
) {}
