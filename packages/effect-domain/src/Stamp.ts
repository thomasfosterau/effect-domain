/**
 * Stamped fields: kernel-managed fields `Aggregate.execute` fills at commit
 * from the commit's time, actor and tenant. `Audit`, `Tenancy` and `Archive`
 * declare them; a handler never sets one (`FIELD-001`, `STAMP-001`).
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import type * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as FieldRole from "./FieldRole.ts";
import type * as Type from "./Type.ts";

/**
 * What a stamped field records: the instance's tenant, when and by whom it
 * was created or last changed, or when it was archived.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Kind = Schema.Literals([
  "tenant",
  "createdAt",
  "createdBy",
  "updatedAt",
  "updatedBy",
  "archivedAt",
]);

/**
 * @category models
 * @since 0.1.0
 */
export type Kind = typeof Kind.Type;

/**
 * The annotation key a field's stamp is stored under, beside its roles.
 *
 * @category annotations
 * @since 0.1.0
 */
export const STAMP_KEY = "effect-domain/stamp";

/**
 * Mark a field as stamped with `kind`, which also makes it kernel-managed.
 * `Audit.fields`, `Tenancy.fields` and `Archive.fields` are the stamped
 * fields an application declares; use this for a stamp under another name.
 *
 * @category annotations
 * @since 0.1.0
 */
export const stamped =
  <K extends Kind>(kind: K) =>
  <S extends Schema.Top>(schema: S): S & FieldRole.Roled<"managed"> & FieldRole.Stamped<K> =>
    stampWith(kind, FieldRole.managed(schema));

function stampWith<K extends Kind, S extends Schema.Top>(
  kind: K,
  schema: S,
): S & FieldRole.Stamped<K>;
function stampWith(kind: Kind, schema: Schema.Top): Schema.Top {
  return schema.annotate({ [STAMP_KEY]: kind });
}

const isKind = Schema.is(Kind);

/**
 * The stamp `schema` carries, if any.
 *
 * @category getters
 * @since 0.1.0
 */
export const kindOf = (schema: Schema.Constraint): Option.Option<Kind> =>
  Option.liftPredicate(Schema.resolveAnnotations(schema)?.[STAMP_KEY], isKind);

/**
 * The fields `type` declares or inherits that are stamped with `kind`, in
 * field order.
 *
 * @category getters
 * @since 0.1.0
 */
export const fieldsOf = (type: Type.Any, kind: Kind): ReadonlyArray<string> =>
  Array.filterMap(Record.toEntries(type.fields), ([field, schema]) =>
    Option.contains(kindOf(schema), kind) ? Result.succeed(field) : Result.failVoid,
  );

/**
 * The time, actor and tenant of one commit, as `Aggregate.execute` reads
 * them from `Clock`, `Audit.CurrentActor` and `Tenancy.CurrentTenant`, and
 * whether the command archives or restores the instance.
 *
 * @category models
 * @since 0.1.0
 */
export interface Commit {
  readonly at: DateTime.Utc;
  readonly actor: Option.Option<string>;
  readonly tenant: Option.Option<string>;
  readonly archiving: "archive" | "restore" | "keep";
}

/** The first value of a field of `type` stamped with `kind`; `none` when there is no such field. */
const stampOf = (type: Type.Any, kind: Kind, fields: FieldRole.Values): Option.Option<unknown> =>
  Option.flatMap(Array.head(fieldsOf(type, kind)), (field) => Record.get(fields, field));

/**
 * The tenant of an instance of `type`; `none` when `type` is not
 * tenant-scoped.
 *
 * @category getters
 * @since 0.1.0
 */
export const tenantOf = (type: Type.Any, fields: FieldRole.Values): Option.Option<unknown> =>
  stampOf(type, "tenant", fields);

/**
 * Whether an instance of `type` is archived: its `archivedAt` stamp holds a
 * time.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isArchived = (type: Type.Any, fields: FieldRole.Values): boolean =>
  Option.exists(
    stampOf(type, "archivedAt", fields),
    (at) => Option.isOption(at) && Option.isSome(at),
  );

/** The value `commit` gives a field stamped with `kind`; `none` for a missing tenant. */
const stampValue = (
  kind: Kind,
  kept: Option.Option<unknown>,
  created: boolean,
  commit: Commit,
): Option.Option<unknown> => {
  const restored = created || commit.archiving === "restore";
  return Match.value(kind).pipe(
    Match.when("tenant", () =>
      created ? commit.tenant : Option.orElse(kept, () => commit.tenant),
    ),
    Match.when("createdAt", () => (created ? Option.some(commit.at) : kept)),
    Match.when("createdBy", () => (created ? Option.some(commit.actor) : kept)),
    Match.when("updatedAt", () => Option.some(commit.at)),
    Match.when("updatedBy", () => Option.some(commit.actor)),
    Match.when("archivedAt", () =>
      restored
        ? Option.some(Option.none())
        : commit.archiving === "archive"
          ? Option.some(Option.some(commit.at))
          : kept,
    ),
    Match.exhaustive,
  );
};

/**
 * `next` with every stamped field of its type filled for `commit`
 * (`STAMP-001`): the tenant from the commit on create and kept after, the
 * creation stamps set on create and kept after, the update stamps set every
 * time, and `archivedAt` empty on create, set by `Archive.Archive`, cleared
 * by `Archive.Restore` and kept otherwise. Whatever a handler put in a
 * stamped field is replaced. `none` when a tenant-scoped instance is created
 * with no tenant in scope.
 *
 * @category combinators
 * @since 0.1.0
 */
export function apply<I extends Type.Instance<Type.Any>>(
  type: Type.Any,
  next: I,
  previous: Option.Option<I>,
  commit: Commit,
): Option.Option<I>;
export function apply(
  type: Type.Any,
  next: Type.Instance<Type.Any>,
  previous: Option.Option<Type.Instance<Type.Any>>,
  commit: Commit,
): Option.Option<Type.Instance<Type.Any>> {
  const created = Option.isNone(previous);
  const stamps = Array.filterMap(Record.toEntries(type.fields), ([field, schema]) =>
    Option.match(kindOf(schema), {
      onNone: () => Result.failVoid,
      onSome: (kind) =>
        Result.succeed(
          Option.map(
            stampValue(
              kind,
              Option.flatMap(previous, (instance) => Record.get(instance.fields, field)),
              created,
              commit,
            ),
            (value) => [field, value] as const,
          ),
        ),
    }),
  );
  return Option.map(Option.all(stamps), (entries) => ({
    ...next,
    fields: { ...next.fields, ...Record.fromEntries(entries) },
  }));
}
