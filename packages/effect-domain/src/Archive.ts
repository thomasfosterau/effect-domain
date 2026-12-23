/**
 * Archiving: an instance is never hard-deleted. `Archive.Archive` stamps
 * `archivedAt`, `Archive.Restore` clears it, an archived instance accepts no
 * other command (`ARCHIVE-001`) and default reads leave it out
 * (`ARCHIVE-002`).
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Decision from "./Decision.ts";
import type * as FieldRole from "./FieldRole.ts";
import * as Stamp from "./Stamp.ts";
import type * as Type from "./Type.ts";

/**
 * The archive stamp, to spread into a type's fields to make it (and every
 * subtype) archivable. Kernel-managed: empty on create, set by
 * {@link Archive}, cleared by {@link Restore}.
 *
 * @category fields
 * @since 0.1.0
 */
export const fields = {
  archivedAt: Stamp.stamped("archivedAt")(Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)),
};

/**
 * Archive an instance. Register it with `.handles(Archive.Archive, Archive.archive)`.
 *
 * @category commands
 * @since 0.1.0
 */
export class Archive extends Schema.TaggedClass<Archive, { readonly brand: unique symbol }>()(
  "Archive",
  {},
) {}

/**
 * Restore an archived instance. Register it with `.handles(Archive.Restore, Archive.restore)`.
 *
 * @category commands
 * @since 0.1.0
 */
export class Restore extends Schema.TaggedClass<Restore, { readonly brand: unique symbol }>()(
  "Restore",
  {},
) {}

/**
 * An instance was archived. List it in the aggregate's `events`.
 *
 * @category events
 * @since 0.1.0
 */
export class Archived extends Schema.TaggedClass<Archived, { readonly brand: unique symbol }>()(
  "Archived",
  {},
) {}

/**
 * An archived instance was restored. List it in the aggregate's `events`.
 *
 * @category events
 * @since 0.1.0
 */
export class Restored extends Schema.TaggedClass<Restored, { readonly brand: unique symbol }>()(
  "Restored",
  {},
) {}

const archivedAt = (instance: Type.Instance<Type.Any>): boolean => {
  const values: FieldRole.Values = instance.fields;
  return Option.exists(
    Record.get(values, "archivedAt"),
    (at) => Option.isOption(at) && Option.isSome(at),
  );
};

/**
 * The handler for {@link Archive}: `Archived`, or `Unchanged` when the
 * instance is archived already. `Aggregate.execute` stamps `archivedAt`.
 *
 * @category handlers
 * @since 0.1.0
 */
export const archive = <I extends Type.Instance<Type.Any>>(
  instance: I,
  _command: Archive,
): Effect.Effect<Decision.Decision<I, Archived>> =>
  Effect.succeed(
    archivedAt(instance) ? Decision.unchanged : Decision.accept(instance, [new Archived()]),
  );

/**
 * The handler for {@link Restore}: `Restored`, or `Unchanged` when the
 * instance is not archived. `Aggregate.execute` clears `archivedAt`.
 *
 * @category handlers
 * @since 0.1.0
 */
export const restore = <I extends Type.Instance<Type.Any>>(
  instance: I,
  _command: Restore,
): Effect.Effect<Decision.Decision<I, Restored>> =>
  Effect.succeed(
    archivedAt(instance) ? Decision.accept(instance, [new Restored()]) : Decision.unchanged,
  );

const isArchive = Schema.is(Archive);
const isRestore = Schema.is(Restore);

/**
 * Whether `command` archives, restores, or leaves the archive stamp as it is.
 *
 * @category getters
 * @since 0.1.0
 */
export const intentOf = (command: { readonly _tag: string }): Stamp.Commit["archiving"] =>
  isArchive(command) ? "archive" : isRestore(command) ? "restore" : "keep";

/**
 * The default read filter (`ARCHIVE-002`): whether an instance of `type` is
 * active, that is, not archived. A read that should include archived
 * instances says so explicitly.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isActive = (type: Type.Any, instance: Type.Instance<Type.Any>): boolean =>
  !Stamp.isArchived(type, instance.fields);
