/**
 * Field roles: facts about a declared field that every encoding honours. A
 * kernel-managed field is set at commit and never taken from a payload; a
 * sensitive one stays in state and the table encoding and never leaves the
 * server; a write-once one is set on create and never changed; a translatable
 * one (experimental) has a value per locale (`Locale`).
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { FieldRoleViolated } from "./Errors.ts";
import * as OpenStatement from "./OpenStatement.ts";
import type * as Type from "./Type.ts";

/**
 * The roles a declared field can carry.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Role = Schema.Literals(["managed", "sensitive", "writeOnce", "translatable"]);

/**
 * @category models
 * @since 0.1.0
 */
export type Role = typeof Role.Type;

/**
 * The annotation key the roles are stored under, for adapters that read a
 * schema's annotations directly.
 *
 * @category annotations
 * @since 0.1.0
 */
export const ROLES_KEY = "effect-domain/fieldRoles";

declare const RolesTypeId: unique symbol;

/**
 * The compile-time mark a role annotator leaves on a field's schema, so the
 * derived create and update shapes are typed as well as built.
 *
 * @category type-level
 * @since 0.1.0
 */
export interface Roled<R extends Role> {
  readonly [RolesTypeId]: { readonly [K in R]: true };
}

declare const StampedTypeId: unique symbol;

/**
 * The compile-time mark `Stamp.stamped` leaves on a kernel-managed field that
 * `Aggregate.execute` fills at commit, so {@link ManagedValues} never asks a
 * handler for it.
 *
 * @category type-level
 * @since 0.1.0
 */
export interface Stamped<K extends string> {
  readonly [StampedTypeId]: K;
}

/**
 * The keys of `Fields` the kernel stamps at commit.
 *
 * @category type-level
 * @since 0.1.0
 */
export type StampedKeys<Fields extends Schema.Struct.Fields> = {
  [K in keyof Fields]: Fields[K] extends Stamped<string> ? K : never;
}[keyof Fields];

const isRoles = Schema.is(Schema.Array(Role));

/**
 * The roles `schema` carries, in the order they were added. Reads the
 * schema's own annotations, which `Schema.optionalKey` shares with the schema
 * it wraps.
 *
 * @category getters
 * @since 0.1.0
 */
export const rolesOf = (schema: Schema.Constraint): ReadonlyArray<Role> => {
  const roles = Schema.resolveAnnotations(schema)?.[ROLES_KEY];
  return isRoles(roles) ? roles : [];
};

/**
 * Whether `schema` carries `role`.
 *
 * @category predicates
 * @since 0.1.0
 */
export const has = (schema: Schema.Constraint, role: Role): boolean =>
  Array.contains(rolesOf(schema), role);

function mark<R extends Role>(role: R): <S extends Schema.Top>(schema: S) => S & Roled<R>;
function mark(role: Role): (schema: Schema.Top) => Schema.Top {
  return (schema) =>
    has(schema, role) ? schema : schema.annotate({ [ROLES_KEY]: [...rolesOf(schema), role] });
}

/**
 * Mark a field kernel-managed: an id, a version or an audit stamp, set at
 * commit and never accepted from a command input or a create or update
 * payload (`FIELD-001`). Apply it to the field's whole schema, or to the
 * schema inside `Schema.optionalKey`.
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Account = Type.make("Account", {
 *   fields: { email: Schema.String, createdAt: FieldRole.managed(Schema.Finite) },
 * })
 *
 * deepStrictEqual(FieldRole.fieldsWith(Account, "managed"), ["createdAt"])
 * ```
 *
 * @category annotations
 * @since 0.1.0
 */
export const managed: <S extends Schema.Top>(schema: S) => S & Roled<"managed"> = mark("managed");

/**
 * Mark a field sensitive: kept in state and the table encoding, never in the
 * resource encoding, a legation replica or RDF (`FIELD-003`).
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Account = Type.make("Account", {
 *   fields: { email: Schema.String, passwordHash: FieldRole.sensitive(Schema.String) },
 * })
 *
 * deepStrictEqual(Object.keys(FieldRole.exposedFields(Account)), ["email"])
 * ```
 *
 * @category annotations
 * @since 0.1.0
 */
export const sensitive: <S extends Schema.Top>(schema: S) => S & Roled<"sensitive"> =
  mark("sensitive");

/**
 * Mark a field write-once: settable on create, never changed after
 * (`FIELD-002`).
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Account = Type.make("Account", {
 *   fields: { email: Schema.String, handle: FieldRole.writeOnce(Schema.String) },
 * })
 *
 * deepStrictEqual(Object.keys(FieldRole.updateInput(Account).fields), ["email", "handle"])
 * ```
 *
 * @category annotations
 * @since 0.1.0
 */
export const writeOnce: <S extends Schema.Top>(schema: S) => S & Roled<"writeOnce"> =
  mark("writeOnce");

/**
 * Mark a field translatable: plain text or a rich-text document with a value
 * per locale (ADR-0012). An instance's declared fields hold it in its base
 * locale, and `Locale.patch` writes the others. Experimental.
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Note = Type.make("Note", {
 *   fields: { title: FieldRole.translatable(Schema.String), words: Schema.Number },
 * })
 *
 * deepStrictEqual(FieldRole.fieldsWith(Note, "translatable"), ["title"])
 * ```
 *
 * @category annotations
 * @since 0.1.0
 */
export const translatable: <S extends Schema.Top>(schema: S) => S & Roled<"translatable"> =
  mark("translatable");

/**
 * The keys of `Fields` whose schema carries `R`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type KeysWith<Fields extends Schema.Struct.Fields, R extends Role> = {
  [K in keyof Fields]: Fields[K] extends Roled<R> ? K : never;
}[keyof Fields];

/** A key a payload must not carry. */
type Forbidden = Schema.optionalKey<Schema.Never>;

/**
 * The fields of a create payload: every declared field, with each
 * kernel-managed one forbidden.
 *
 * @category type-level
 * @since 0.1.0
 */
export type CreateFields<Fields extends Schema.Struct.Fields> = {
  readonly [K in keyof Fields]: K extends KeysWith<Fields, "managed"> ? Forbidden : Fields[K];
};

/**
 * The fields of an update payload: every declared field made optional, with
 * each kernel-managed and write-once one forbidden.
 *
 * @category type-level
 * @since 0.1.0
 */
export type UpdateFields<Fields extends Schema.Struct.Fields> = {
  readonly [K in keyof Fields]: K extends
    | KeysWith<Fields, "managed">
    | KeysWith<Fields, "writeOnce">
    ? Forbidden
    : Fields[K] extends { readonly "~type.optionality": "optional" }
      ? Fields[K]
      : Schema.optionalKey<Fields[K]>;
};

/**
 * The fields an encoding that leaves the server carries: every declared field
 * but the sensitive ones.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ExposedFields<Fields extends Schema.Struct.Fields> = {
  readonly [K in Exclude<keyof Fields, KeysWith<Fields, "sensitive">>]: Fields[K];
};

/**
 * A create payload for `T`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type CreateInput<T extends Type.Any> = Schema.Struct.Type<CreateFields<T["fields"]>>;

/**
 * An update payload for `T`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type UpdateInput<T extends Type.Any> = Schema.Struct.Type<UpdateFields<T["fields"]>>;

/**
 * The values of `T`'s kernel-managed fields, less the stamped ones
 * `Aggregate.execute` fills at commit.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ManagedValues<T extends Type.Any> = Pick<
  Type.FieldsOf<T>,
  Exclude<KeysWith<T["fields"], "managed">, StampedKeys<T["fields"]>> & keyof Type.FieldsOf<T>
>;

/**
 * The names of the fields `type` declares or inherits that carry `role`, in
 * field order.
 *
 * @category getters
 * @since 0.1.0
 */
export const fieldsWith = (type: Type.Any, role: Role): ReadonlyArray<string> =>
  Array.filterMap(Record.toEntries(type.fields), ([field, schema]) =>
    has(schema, role) ? Result.succeed(field) : Result.failVoid,
  );

const forbidden = Schema.optionalKey(Schema.Never);

const isOptional = (schema: Schema.Constraint): boolean => schema.ast.context?.isOptional === true;

/**
 * The schema of a create payload for `type`. Decoding fails when the payload
 * carries a kernel-managed field (`FIELD-001`). A resource encoding derives
 * its create document from it.
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * const Account = Type.make("Account", {
 *   fields: { email: Schema.String, createdAt: FieldRole.managed(Schema.Finite) },
 * })
 * const decode = Schema.decodeUnknownExit(FieldRole.createInput(Account))
 *
 * strictEqual(decode({ email: "ada@example.com" })._tag, "Success")
 * strictEqual(decode({ email: "ada@example.com", createdAt: 0 })._tag, "Failure")
 * ```
 *
 * @category schemas
 * @since 0.1.0
 */
export function createInput<T extends Type.Any>(type: T): Schema.Struct<CreateFields<T["fields"]>>;
export function createInput(type: Type.Any): Schema.Struct<Schema.Struct.Fields> {
  return Schema.Struct(
    Record.map(type.fields, (schema) => (has(schema, "managed") ? forbidden : schema)),
  );
}

/**
 * The schema of an update payload for `type`: every field optional, and
 * decoding fails when the payload carries a kernel-managed or write-once
 * field (`FIELD-001`, `FIELD-002`). A resource encoding derives its update
 * document from it.
 *
 * @category schemas
 * @since 0.1.0
 */
export function updateInput<T extends Type.Any>(type: T): Schema.Struct<UpdateFields<T["fields"]>>;
export function updateInput(type: Type.Any): Schema.Struct<Schema.Struct.Fields> {
  return Schema.Struct(
    Record.map(type.fields, (schema) =>
      has(schema, "managed") || has(schema, "writeOnce")
        ? forbidden
        : isOptional(schema)
          ? schema
          : Schema.optionalKey(schema),
    ),
  );
}

/**
 * The fields of `type` an encoding that leaves the server may carry: all but
 * the sensitive ones (`FIELD-003`).
 *
 * @category getters
 * @since 0.1.0
 */
export function exposedFields<T extends Type.Any>(type: T): ExposedFields<T["fields"]>;
export function exposedFields(type: Type.Any): Schema.Struct.Fields {
  return Record.filter(type.fields, (schema) => !has(schema, "sensitive"));
}

const violation = (
  type: Type.Any,
  field: string,
  role: Exclude<Role, "translatable">,
  message: string,
) => new FieldRoleViolated({ type: type.name, field, role, message });

/**
 * Field values by name, as a payload or an instance's fields hold them.
 *
 * @category models
 * @since 0.1.0
 */
export type Values = Record.ReadonlyRecord<string, unknown>;

/** The entries of `values` that are fields of `type`, leaving out a command's `_tag` and the like. */
const ownFields = (type: Type.Any, values: Values): Values =>
  Record.filter(values, (_, field) => Record.has(type.fields, field));

/**
 * A new instance of `type` from a create payload and the values of its
 * kernel-managed fields; the stamped ones are left for `Aggregate.execute`
 * to fill at commit. Fails `FieldRoleViolated` when the payload carries a
 * kernel-managed field (`FIELD-001`); keys that are not fields of `type`,
 * such as a command's `_tag`, are left out.
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Account = Type.make("Account", {
 *   fields: { email: Schema.String, createdAt: FieldRole.managed(Schema.Finite) },
 * })
 *
 * const account = Effect.runSync(
 *   FieldRole.create(Account, { email: "ada@example.com" }, { createdAt: 0 }),
 * )
 * deepStrictEqual(account.fields, { email: "ada@example.com", createdAt: 0 })
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function create<T extends Type.Any>(
  type: T,
  input: CreateInput<T>,
  managed: ManagedValues<T>,
): Effect.Effect<Type.Instance<T>, FieldRoleViolated>;
export function create(
  type: Type.Any,
  input: Values,
  stamps: Values,
): Effect.Effect<Type.Instance<Type.Any>, FieldRoleViolated> {
  const smuggled = Array.findFirst(fieldsWith(type, "managed"), (field) =>
    Record.has(input, field),
  );
  if (Option.isSome(smuggled)) {
    return Effect.fail(
      violation(
        type,
        smuggled.value,
        "managed",
        `${type.name}.${smuggled.value} is kernel-managed and cannot be given on create`,
      ),
    );
  }
  return Effect.succeed({
    type: type.name,
    fields: { ...ownFields(type, input), ...stamps },
    statements: OpenStatement.empty,
  });
}

/**
 * Check that a change from `before` to `after` keeps every kernel-managed and
 * write-once field of `type` as it was (`FIELD-001`, `FIELD-002`). A handler
 * that builds its next state by hand runs it before accepting; the kernel's
 * own stamping happens at commit, after the decision.
 *
 * @category validation
 * @since 0.1.0
 */
export const checkTransition = (
  type: Type.Any,
  before: Values,
  after: Values,
): Effect.Effect<void, FieldRoleViolated> => {
  const changed = (field: string) =>
    !Equal.equals(Record.get(before, field), Record.get(after, field));
  const moved = Array.findFirst(
    Array.flatMap(["managed", "writeOnce"] as const, (role) =>
      Array.map(fieldsWith(type, role), (field) => ({ field, role })),
    ),
    ({ field }) => changed(field),
  );
  return Option.match(moved, {
    onNone: () => Effect.void,
    onSome: ({ field, role }) =>
      Effect.fail(
        violation(
          type,
          field,
          role,
          role === "managed"
            ? `${type.name}.${field} is kernel-managed; only the kernel sets it`
            : `${type.name}.${field} is write-once and cannot change after create`,
        ),
      ),
  });
};

/**
 * `instance` with an update payload applied. Fails `FieldRoleViolated` when
 * the payload carries a kernel-managed field or changes a write-once one
 * (`FIELD-001`, `FIELD-002`); keys that are not fields of `type` are left
 * out. `instance` may be of `type` or any subtype, whose fields keep the
 * roles they inherit.
 *
 * @example
 * ```ts
 * import { FieldRole, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * const Account = Type.make("Account", {
 *   fields: { email: Schema.String, handle: FieldRole.writeOnce(Schema.String) },
 * })
 * const ada = Type.of(Account, { email: "ada@example.com", handle: "ada" })
 *
 * const moved = Effect.runSync(FieldRole.update(Account, ada, { email: "ada@example.org" }))
 * strictEqual(moved.fields.email, "ada@example.org")
 * ```
 *
 * @category combinators
 * @since 0.1.0
 */
export function update<T extends Type.Any, I extends Type.Instance<Type.Any>>(
  type: T,
  instance: I,
  patch: UpdateInput<T>,
): Effect.Effect<I, FieldRoleViolated>;
export function update(
  type: Type.Any,
  instance: Type.Instance<Type.Any>,
  patch: Values,
): Effect.Effect<Type.Instance<Type.Any>, FieldRoleViolated> {
  const fields = { ...instance.fields, ...ownFields(type, patch) };
  return Effect.as(checkTransition(type, instance.fields, fields), { ...instance, fields });
}
