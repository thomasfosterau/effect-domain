/**
 * Reads: a declared, persistence-neutral way to fetch the instances of a
 * type's extent, as rows of its fields and computed fields, filtered, sorted
 * and windowed by effect-ext's `Query`. A read is data: each backend supplies
 * an implementation, and {@link evaluate} is the in-memory one every other
 * must agree with (ADR-0006).
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Query from "@thomasfosterau/effect-ext/Query";
import { CrossTenantAccess, DeclarationError, type TransientFailure } from "./Errors.ts";
import * as FieldRole from "./FieldRole.ts";
import * as Locale from "./Locale.ts";
import type * as Relationship from "./Relationship.ts";
import * as Stamp from "./Stamp.ts";
import { CurrentTenant } from "./Tenancy.ts";
import type * as Type from "./Type.ts";

/**
 * A computed field: a pure function of an instance's declared fields and the
 * schema of its value. It is never stored or decided; a read evaluates it for
 * each row, and filters and sorts on it like any field.
 *
 * @category models
 * @since 0.1.0
 */
export interface Computed<Fields, S extends Schema.Top = Schema.Top> {
  readonly schema: S;
  compute(fields: Fields): S["Type"];
}

/**
 * Computed fields by name, over the declared fields `Fields`.
 *
 * @category models
 * @since 0.1.0
 */
export type ComputedFields<Fields = unknown> = Record.ReadonlyRecord<string, Computed<Fields>>;

/**
 * Declares one computed field, from the schema of its value and the pure
 * function that derives it from the declared fields. A read or a trait hands
 * it to its `computed` option, typed by the fields it computes over.
 *
 * @category models
 * @since 0.1.0
 */
export type Field<Fields> = <S extends Schema.Top>(
  schema: S,
  compute: (fields: Fields) => S["Type"],
) => Computed<Fields, S>;

/**
 * The {@link Field} constructor `computed` options receive.
 *
 * @category constructors
 * @since 0.1.0
 */
export const field = <S extends Schema.Top, Fields>(
  schema: S,
  compute: (fields: Fields) => S["Type"],
): Computed<Fields, S> => ({ schema, compute });

/**
 * The schemas of a row's fields: its id, its instance type's name, the read
 * type's declared and inherited fields and the computed fields, and the
 * locale served when the type has translatable fields.
 *
 * @category type-level
 * @since 0.1.0
 */
export type RowFields<
  T extends Type.Any,
  C extends Record.ReadonlyRecord<string, Computed<unknown>>,
> = {
  readonly id: typeof Schema.String;
  readonly type: typeof Schema.String;
} & T["fields"] & { readonly [K in keyof C]: C[K]["schema"] } & LocaleField<T>;

/**
 * The `locale` field of a row of a type with translatable fields: the locale
 * its translatable fields were served in, `None` for an instance no locale
 * has been written for. Experimental.
 *
 * @category type-level
 * @since 0.1.0
 */
export type LocaleField<T extends Type.Any> = [Locale.TranslatableKeys<T["fields"]>] extends [never]
  ? unknown
  : { readonly locale: Schema.Option<typeof Locale.Tag> };

/**
 * How a read is run beyond its parameters and query. `locales` is the
 * caller's locale preference list, most preferred first: each row's
 * translatable fields are served, and filtered and sorted, in the first
 * locale its instance carries (`Locale.resolve`). Experimental.
 *
 * @category models
 * @since 0.1.0
 */
export interface RunOptions {
  readonly locales?: ReadonlyArray<string>;
}

/**
 * What an implementation and {@link evaluate} receive beyond
 * {@link RunOptions}: the tenant the read runs in, which {@link run} takes
 * from `Tenancy.CurrentTenant` and never from its caller (`TENANT-001`).
 * Absent, no tenant-scoped instance is visible.
 *
 * @category models
 * @since 0.1.0
 */
export interface ScopedOptions extends RunOptions {
  readonly tenant?: string;
}

/**
 * One row of a read's result.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Row<F extends Schema.Struct.Fields> = Schema.Struct.Type<F>;

/**
 * `F` without its index signature: the fields named when `F` was inferred,
 * none when it was left out and inferred as its constraint.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Known<F> = { readonly [K in keyof F as string extends K ? never : K]: F[K] };

/**
 * Decoded parameters of any read.
 *
 * @category models
 * @since 0.1.0
 */
export type AnyParams = Schema.Struct.Type<Schema.Struct.Fields>;

type UnionToIntersection<U> = (U extends unknown ? (u: U) => void : never) extends (
  i: infer I,
) => void
  ? I
  : never;

/**
 * The computed fields a type's traits declare, merged.
 *
 * @category type-level
 * @since 0.1.0
 */
export type TraitComputed<T extends Type.Any> = [T["traits"][number]] extends [never]
  ? unknown
  : UnionToIntersection<T["traits"][number]["computed"]>;

/**
 * The computed fields of the supertype reads a read composes, merged.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Composed<Supers extends ReadonlyArray<Any>> = [Supers[number]] extends [never]
  ? unknown
  : UnionToIntersection<Supers[number]["computed"]>;

/**
 * The parameters of the supertype reads a read composes, merged.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ComposedParameters<Supers extends ReadonlyArray<Any>> = [Supers[number]] extends [never]
  ? unknown
  : UnionToIntersection<Supers[number]["parameters"]["fields"]>;

/**
 * What a read needs of the ontology: an `Ontology.Ontology` is one.
 *
 * @category models
 * @since 0.1.0
 */
export interface OntologyView {
  get(name: string): Option.Option<Type.Any>;
  extent(type: Type.Any): ReadonlyArray<Type.Any>;
  relationships(type: Type.Any): ReadonlyArray<Relationship.Relationship>;
  inverses(type: Type.Any): ReadonlyArray<Relationship.Inverse>;
  targets(instance: Type.Instance<Type.Any>): ReadonlyArray<Relationship.Targets>;
}

/**
 * The service key a read's implementations are provided under.
 *
 * @category models
 * @since 0.1.0
 */
export interface For<in out Name extends string> {
  readonly read: Name;
}

/**
 * A read implementation: answers the read for one backend. It receives the
 * decoded parameters and the query {@link narrow} built for them, already
 * holding the read's own filter and the tenant scope, runs that query as
 * given, and returns the window of rows; it agrees with {@link evaluate}
 * (`READ-001`). `options.tenant` is the tenant {@link run} ran in.
 *
 * @category models
 * @since 0.1.0
 */
export interface Implementation<in Params, in out RowType> {
  readonly run: (
    params: Params,
    query: Query.Query<RowType>,
    options?: ScopedOptions,
  ) => Effect.Effect<ReadonlyArray<RowType>, TransientFailure>;
}

/**
 * A read, erased: what a backend walks to implement any read.
 *
 * @category models
 * @since 0.1.0
 */
export interface Any {
  readonly name: string;
  readonly type: Type.Any;
  readonly ontology: OntologyView;
  readonly parameters: Schema.Struct<Schema.Struct.Fields>;
  readonly computed: Record.ReadonlyRecord<string, Computed<unknown>>;
  readonly result: Schema.Struct<Schema.Struct.Fields>;
  readonly supertypes: ReadonlyArray<Any>;
  /** The read's own filter for given parameters. */
  filter(params: AnyParams): Query.Expr;
  readonly relationships: Query.Relationships;
}

/**
 * A read declared by {@link make}.
 *
 * @category models
 * @since 0.1.0
 */
export interface Read<
  Name extends string,
  T extends Type.Any,
  P extends Schema.Struct.Fields,
  C extends Record.ReadonlyRecord<string, Computed<unknown>>,
> extends Any {
  readonly name: Name;
  readonly type: T;
  readonly parameters: Schema.Struct<P>;
  /** Every computed field of a row: the read's own, its traits' and its supertype reads'. */
  readonly computed: C;
  /** The schema of one row. */
  readonly result: Schema.Struct<RowFields<T, C>>;
  /** The read's own filter for given parameters, its supertype reads' included. */
  filter(params: Schema.Struct.Type<P>): Query.Filter<Row<RowFields<T, C>>>;
  /** The JSON codec of a whole query over the rows, `Exists` over every relationship included. */
  readonly Query: Schema.Codec<Query.Query<Row<RowFields<T, C>>>, Query.QueryEncoded>;
  /** Typed filter and sort constructors over the rows. */
  readonly fields: Query.Fields<Row<RowFields<T, C>>>;
  /**
   * Narrows the read by a filter of its own, from its parameters; the
   * caller's query narrows it further. Each call adds one, and all must hold.
   */
  where(
    filter: (
      params: Schema.Struct.Type<P>,
      row: Query.Fields<Row<RowFields<T, C>>>,
    ) => Query.Filter<Row<RowFields<T, C>>>,
  ): Read<Name, T, P, C>;
  /** Where the read's implementation is provided: `Layer.succeed(read.Implementation, …)`. */
  readonly Implementation: Context.Service<
    For<Name>,
    Implementation<Schema.Struct.Type<P>, Row<RowFields<T, C>>>
  >;
}

/**
 * The parameters a read takes.
 *
 * @category type-level
 * @since 0.1.0
 */
export type ParamsOf<R extends Any> = Schema.Struct.Type<R["parameters"]["fields"]>;

/**
 * One row of a read's result.
 *
 * @category type-level
 * @since 0.1.0
 */
export type RowOf<R extends Any> = Schema.Struct.Type<R["result"]["fields"]>;

/**
 * How {@link make} declares a read.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<
  T extends Type.Any,
  P extends Schema.Struct.Fields,
  Own extends Record.ReadonlyRecord<string, Computed<Type.FieldsOf<T>>>,
  Supers extends ReadonlyArray<Any>,
> {
  /** The ontology `type` belongs to. */
  readonly ontology: OntologyView;
  /** The type read; its rows are its extent's instances. */
  readonly type: T;
  /** Reads on `type`'s supertypes this one extends with its own fields. */
  readonly supertypes?: Supers;
  readonly parameters?: P;
  /** Computed fields over `type`'s declared and inherited fields, built with `make`. */
  computed?(make: Field<Type.FieldsOf<T>>): Own;
}

const reserved = ["id", "type"] as const;

/** Whether `type` has translatable fields, so its rows carry `locale`. */
const isLocalised = (type: Type.Any): boolean =>
  Array.isReadonlyArrayNonEmpty(FieldRole.fieldsWith(type, "translatable"));

const declarationError = (type: string, message: string) => new DeclarationError({ type, message });

const mergeChecked = <A>(
  type: string,
  what: string,
  layers: ReadonlyArray<readonly [string, Record.ReadonlyRecord<string, A>]>,
  taken: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, A> =>
  Array.reduce(layers, Record.empty<string, A>(), (merged, [from, layer]) =>
    Array.reduce(Record.toEntries(layer), merged, (acc, [name, value]) => {
      if (Array.contains(taken, name)) {
        throw declarationError(type, `${from}'s ${what} ${name} clashes with a field of the row`);
      }
      return Option.match(Record.get(acc, name), {
        onNone: () => Record.set(acc, name, value),
        onSome: (existing) => {
          if (existing !== value) {
            throw declarationError(type, `two ${what}s named ${name} reach ${type}'s read`);
          }
          return acc;
        },
      });
    }),
  );

/** The fields of a related record a nested filter tests: no computed fields. */
const relatedSchema = (type: Type.Any): Schema.Struct<Schema.Struct.Fields> =>
  Schema.Struct({ id: Schema.String, type: Schema.String, ...type.fields });

const relationshipsOf = (ontology: OntologyView): ((type: Type.Any) => Query.Relationships) => {
  const memo = MutableHashMap.empty<string, Query.Relationships>();
  const of = (type: Type.Any): Query.Relationships => {
    const known = MutableHashMap.get(memo, type.name);
    if (Option.isSome(known)) {
      return known.value;
    }
    const forward = Array.map(
      ontology.relationships(type),
      (relationship) =>
        [
          relationship.name,
          {
            schema: relatedSchema(relationship.range),
            relationships: () => of(relationship.range),
          },
        ] as const,
    );
    const backward = Array.map(
      ontology.inverses(type),
      (inverse) =>
        [
          inverse.name,
          { schema: relatedSchema(inverse.of.domain), relationships: () => of(inverse.of.domain) },
        ] as const,
    );
    const relationships = Record.fromEntries([...forward, ...backward]);
    MutableHashMap.set(memo, type.name, relationships);
    return relationships;
  };
  return of;
};

/**
 * Declares a read of `type`'s extent. Its rows hold each instance's id
 * (encoded), its instance type's name, `type`'s declared and inherited
 * fields, and the computed fields: its own, those of the traits `type`
 * includes, and those of the supertype reads it extends, whose parameters and
 * filters it takes too. A filter may cross every relationship and inverse of
 * `type` with `Query.exists`; the related record's fields are its range
 * type's, with its id and type but no computed fields.
 *
 * Throws `DeclarationError` when a supertype read is not on a supertype of
 * `type`, when two computed fields or parameters of the same name reach the
 * read, or when one is named `id`, `type` or after a declared field.
 *
 * @example
 * ```ts
 * import { Ontology, Read, Type } from "@thomasfosterau/effect-domain"
 * import * as Query from "@thomasfosterau/effect-ext/Query"
 * import * as Schema from "effect/Schema"
 *
 * const Post = Type.make("Post", { fields: { title: Schema.String, words: Schema.Number } })
 * const ontology = Ontology.make([Post])
 *
 * const Long = Read.make("LongPosts", {
 *   ontology,
 *   type: Post,
 *   parameters: { atLeast: Schema.Number },
 *   computed: (field) => ({ minutes: field(Schema.Number, (post) => Math.ceil(post.words / 200)) }),
 * }).where(({ atLeast }, post) => post.gte("words", atLeast))
 *
 * const rows = Read.evaluate(
 *   Long,
 *   [
 *     { id: "p-1", instance: Type.of(Post, { title: "Short", words: 120 }) },
 *     { id: "p-2", instance: Type.of(Post, { title: "Long", words: 900 }) },
 *   ],
 *   { atLeast: 500 },
 *   Query.make(),
 * )
 * console.log(rows.map((row) => [row.title, row.minutes]))
 * // → [ [ 'Long', 5 ] ]
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function make<
  const Name extends string,
  T extends Type.Any,
  const P extends Schema.Struct.Fields,
  const Own extends Record.ReadonlyRecord<string, Computed<Type.FieldsOf<T>>>,
  const Supers extends ReadonlyArray<Any> = readonly [],
>(
  name: Name,
  options: Options<T, P, Own, Supers>,
): Read<
  Name,
  T,
  Known<P> & ComposedParameters<Supers>,
  Known<Own> & TraitComputed<T> & Composed<Supers>
>;
export function make(
  name: string,
  options: {
    readonly ontology: OntologyView;
    readonly type: Type.Any;
    readonly supertypes?: ReadonlyArray<Any>;
    readonly parameters?: Schema.Struct.Fields;
    computed?(make: Field<never>): Record.ReadonlyRecord<string, Computed<unknown>>;
  },
): Any {
  const { ontology, type } = options;
  const supertypes = options.supertypes ?? [];
  if (Option.isNone(ontology.get(type.name))) {
    throw declarationError(type.name, `${name} reads ${type.name}, which is not in the ontology`);
  }
  const foreign = Array.findFirst(
    supertypes,
    (read) => read.type === type || !Array.contains(type.ancestors, read.type.name),
  );
  if (Option.isSome(foreign)) {
    throw declarationError(
      type.name,
      `${name} extends ${foreign.value.name}, which reads ${foreign.value.type.name}, not a supertype of ${type.name}`,
    );
  }
  const localised = isLocalised(type);
  const taken = [...reserved, ...(localised ? ["locale"] : []), ...Record.keys(type.fields)];
  const computedFields = mergeChecked(
    type.name,
    "computed field",
    [
      ...Array.map(supertypes, (read) => [read.name, read.computed] as const),
      ...Array.map(type.traits, (trait) => [trait.name, trait.computed] as const),
      [
        name,
        options.computed === undefined
          ? Record.empty<string, Computed<unknown>>()
          : options.computed(field),
      ] as const,
    ],
    taken,
  );
  const parameterFields = mergeChecked(
    type.name,
    "parameter",
    [
      ...Array.map(supertypes, (read) => [read.name, read.parameters.fields] as const),
      [name, options.parameters ?? Record.empty<string, Schema.Constraint>()] as const,
    ],
    [],
  );
  const rowFields: Schema.Struct.Fields = {
    id: Schema.String,
    type: Schema.String,
    ...type.fields,
    ...Record.map(computedFields, (each) => each.schema),
  };
  const result = Schema.Struct(
    localised ? { ...rowFields, locale: Schema.Option(Locale.Tag) } : rowFields,
  );
  const relationships = relationshipsOf(ontology)(type);
  return assemble(
    {
      name,
      type,
      ontology,
      parameters: Schema.Struct(parameterFields),
      computed: computedFields,
      result,
      supertypes,
      relationships,
      Query: Query.QueryFor(result, { relationships }),
      fields: Query.fields<never>(),
      Implementation: Context.Service<For<string>, Implementation<AnyParams, unknown>>(
        `effect-domain/Read/${name}`,
      ),
    },
    [],
  );
}

type Where = (params: AnyParams, row: Query.Fields<never>) => Query.Expr;

/** A read with its own filters; `where` adds one. */
const assemble = <Base extends Omit<Any, "filter"> & { readonly fields: Query.Fields<never> }>(
  base: Base,
  wheres: ReadonlyArray<Where>,
) => ({
  ...base,
  filter: (params: AnyParams): Query.Expr =>
    Query.and(
      ...Array.map(base.supertypes, (read) => read.filter(params)),
      ...Array.map(wheres, (where) => where(params, base.fields)),
    ),
  where: (where: Where) => assemble(base, [...wheres, where]),
});

/**
 * One stored instance as a read sees it: its encoded id and its value.
 *
 * @category models
 * @since 0.1.0
 */
export interface Stored {
  readonly id: string;
  readonly instance: Type.Instance<Type.Any>;
}

const rowOf = (
  read: Any,
  stored: Stored,
  locales: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, unknown> => {
  const resolved = Locale.resolve(stored.instance, locales);
  const row = {
    id: stored.id,
    type: stored.instance.type,
    ...Record.filter(resolved.fields, (_, name) => Record.has(read.type.fields, name)),
    ...Record.map(read.computed, (each) => each.compute(resolved.fields)),
  };
  return isLocalised(read.type) ? { ...row, locale: resolved.locale } : row;
};

const relatedOf = (
  ontology: OntologyView,
  stored: Stored,
  locales: ReadonlyArray<string>,
): Record.ReadonlyRecord<string, unknown> => ({
  ...Option.match(ontology.get(stored.instance.type), {
    onNone: () => ({}),
    onSome: (type) =>
      Record.filter(Locale.resolve(stored.instance, locales).fields, (_, name) =>
        Record.has(type.fields, name),
      ),
  }),
  id: stored.id,
  type: stored.instance.type,
});

const resolverOf = (
  ontology: OntologyView,
  instances: ReadonlyArray<Stored>,
  locales: ReadonlyArray<string>,
): Query.Resolver => {
  const byId = MutableHashMap.fromIterable(
    Array.map(instances, (stored) => [stored.id, stored] as const),
  );
  const typeOf = (stored: Stored) => ontology.get(stored.instance.type);
  const inExtent = (range: Type.Any) => (stored: Stored) =>
    Option.exists(typeOf(stored), (type) => Array.contains(type.ancestors, range.name));
  const related = (ids: ReadonlyArray<string>, range: Type.Any) =>
    Array.map(
      Array.filter(
        Array.getSomes(Array.map(ids, (id) => MutableHashMap.get(byId, id))),
        inExtent(range),
      ),
      (stored) => relatedOf(ontology, stored, locales),
    );
  return (name, record) => {
    const subject =
      Predicate.hasProperty(record, "id") && Predicate.isString(record.id)
        ? MutableHashMap.get(byId, record.id)
        : Option.none<Stored>();
    return Option.match(subject, {
      onNone: () => [],
      onSome: (stored) => {
        const forward = Array.findFirst(
          ontology.targets(stored.instance),
          (targets) => targets.relationship.name === name,
        );
        if (Option.isSome(forward)) {
          return related(forward.value.ids, forward.value.relationship.range);
        }
        return Option.match(
          Option.flatMap(typeOf(stored), (type) =>
            Array.findFirst(ontology.inverses(type), (inverse) => inverse.name === name),
          ),
          {
            onNone: () => [],
            onSome: (inverse) =>
              Array.map(
                Array.filter(
                  instances,
                  (candidate) =>
                    inExtent(inverse.of.domain)(candidate) &&
                    Array.some(
                      ontology.targets(candidate.instance),
                      (targets) =>
                        targets.relationship.constraint === inverse.of.constraint &&
                        Array.contains(targets.ids, stored.id),
                    ),
                ),
                (candidate) => relatedOf(ontology, candidate, locales),
              ),
          },
        );
      },
    });
  };
};

/** A query over any record type, as far as narrowing it needs. */
interface Window {
  readonly filter: Query.Expr;
  readonly sort: ReadonlyArray<{ readonly field: string; readonly direction: "asc" | "desc" }>;
  readonly offset: number;
  readonly limit: Option.Option<number>;
}

/** `query` over any record, with `filter` in place of its own. */
const withFilter = (query: Window, filter: Query.Expr): Query.Query<unknown> => ({
  filter,
  sort: Array.map(query.sort, (key) => ({ field: key.field, direction: key.direction })),
  offset: query.offset,
  limit: query.limit,
});

/** Whether `type`'s instances carry a tenant stamp. */
const isTenantScoped = (type: Type.Any): boolean =>
  Array.isReadonlyArrayNonEmpty(Stamp.fieldsOf(type, "tenant"));

/** The filter that matches no record. */
const nothing: Query.Expr = Query.or();

/**
 * The records of `type`'s extent visible in `tenant`: all of them when none
 * is tenant-scoped; on a tenant-scoped type, those stamped with `tenant`
 * (none without one); on a type whose extent mixes the two, which has no
 * tenant field to test, only the instances of its types that are not
 * tenant-scoped.
 */
const tenantFilter = (
  ontology: OntologyView,
  type: Type.Any,
  tenant: Option.Option<string>,
): Query.Expr => {
  const extent = ontology.extent(type);
  if (!Array.some(extent, isTenantScoped)) {
    return Query.all;
  }
  const global = Array.filter(extent, (member) => !isTenantScoped(member));
  return Option.match(Array.head(Stamp.fieldsOf(type, "tenant")), {
    onNone: () =>
      Query.fields<{ readonly type: string }>().oneOf(
        "type",
        Array.map(global, (each) => each.name),
      ),
    onSome: (tenantField) =>
      Option.match(tenant, {
        onNone: () => nothing,
        onSome: (id): Query.Expr => ({ _tag: "Compare", field: tenantField, op: "eq", value: id }),
      }),
  });
};

/** The type a relationship or inverse of `type` named `name` reaches; `none` for an embedded field. */
const reachedBy = (ontology: OntologyView, type: Type.Any, name: string): Option.Option<Type.Any> =>
  Option.orElse(
    Option.map(
      Array.findFirst(ontology.relationships(type), (relationship) => relationship.name === name),
      (relationship) => relationship.range,
    ),
    () =>
      Option.map(
        Array.findFirst(ontology.inverses(type), (inverse) => inverse.name === name),
        (inverse) => inverse.of.domain,
      ),
  );

/** `filter` over records of `type` with every relationship walk confined to `tenant`. */
const scopeWalks = (
  ontology: OntologyView,
  type: Type.Any,
  filter: Query.Expr,
  tenant: Option.Option<string>,
): Query.Expr =>
  Match.value(filter).pipe(
    Match.tag("Exists", (node): Query.Expr =>
      Option.match(reachedBy(ontology, type, node.relationship), {
        onNone: () => node,
        onSome: (reached) =>
          Query.exists(
            node.relationship,
            Query.and(
              tenantFilter(ontology, reached, tenant),
              scopeWalks(ontology, reached, node.filter, tenant),
            ),
          ),
      }),
    ),
    Match.tag("And", (node) =>
      Query.and(...Array.map(node.filters, (each) => scopeWalks(ontology, type, each, tenant))),
    ),
    Match.tag("Or", (node) =>
      Query.or(...Array.map(node.filters, (each) => scopeWalks(ontology, type, each, tenant))),
    ),
    Match.tag("Not", (node): Query.Expr => ({
      _tag: "Not",
      filter: scopeWalks(ontology, type, node.filter, tenant),
    })),
    Match.orElse((node) => node),
  );

/**
 * The query a read's implementation runs: `query` narrowed by the read's own
 * filter for `params` and confined to `tenant` (`TENANT-001`). A tenant-scoped
 * row matches only when stamped with `tenant`, and so does every instance a
 * relationship or inverse reaches, so neither a row nor an `Exists` sees
 * another tenant's instance; without a tenant, no tenant-scoped instance
 * matches. A type whose extent mixes tenant-scoped and other types has no
 * tenant field to test, so through it only the other types' instances
 * match: read a tenant-scoped subtype on its own read.
 *
 * @example
 * ```ts
 * import { Ontology, Read, Tenancy, Type } from "@thomasfosterau/effect-domain"
 * import * as Option from "effect/Option"
 * import * as Query from "@thomasfosterau/effect-ext/Query"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Invoice = Type.make("Invoice", { fields: { total: Schema.Finite, ...Tenancy.fields } })
 * const Invoices = Read.make("Invoices", { ontology: Ontology.make([Invoice]), type: Invoice })
 *
 * deepStrictEqual(Read.narrow(Invoices, {}, Query.make(), Option.some("acme")).filter, {
 *   _tag: "Compare",
 *   field: "tenantId",
 *   op: "eq",
 *   value: "acme",
 * })
 * ```
 *
 * @category evaluation
 * @since 0.1.0
 */
export function narrow(
  read: Any,
  params: AnyParams,
  query: Query.Query<unknown>,
  tenant: Option.Option<string>,
): Query.Query<unknown>;
export function narrow<Rd extends Any>(
  read: Rd,
  params: ParamsOf<Rd>,
  query: Query.Query<RowOf<Rd>>,
  tenant: Option.Option<string>,
): Query.Query<RowOf<Rd>>;
export function narrow(
  read: Any,
  params: AnyParams,
  query: Window,
  tenant: Option.Option<string>,
): Query.Query<unknown> {
  return narrowed(read, params, query, tenant);
}

const narrowed = (
  read: Any,
  params: AnyParams,
  query: Window,
  tenant: Option.Option<string>,
): Query.Query<unknown> => {
  return withFilter(
    query,
    Query.and(
      tenantFilter(read.ontology, read.type, tenant),
      scopeWalks(read.ontology, read.type, Query.and(read.filter(params), query.filter), tenant),
    ),
  );
};

/**
 * The in-memory implementation every read has, derived from its declaration:
 * the rows of the instances in the read type's extent, computed fields
 * evaluated, run through `Query.run` with the query {@link narrow} builds
 * from the read's own filter for `params`, the caller's `query` and
 * `options.tenant`. `Exists` finds related instances among `instances` by
 * id, through a relationship or its inverse, in the same tenant. Every other
 * implementation of the read agrees with it (`READ-001`). With
 * `options.locales`, translatable fields are served in each instance's
 * preferred locale before filtering and sorting.
 *
 * @example
 * ```ts
 * import { Ontology, Read, Relationship, Type } from "@thomasfosterau/effect-domain"
 * import * as Query from "@thomasfosterau/effect-ext/Query"
 * import * as Schema from "effect/Schema"
 *
 * const Person = Type.make("Person", { fields: { name: Schema.String } })
 * const Post = Type.make("Post", {
 *   fields: { title: Schema.String, author: Relationship.one("Person", { inverse: "posts" }) },
 * })
 * const ontology = Ontology.make([Person, Post])
 * const People = Read.make("People", { ontology, type: Person })
 *
 * const instances = [
 *   { id: "u-1", instance: Type.of(Person, { name: "Ada" }) },
 *   { id: "u-2", instance: Type.of(Person, { name: "Bo" }) },
 *   { id: "p-1", instance: Type.of(Post, { title: "Engines", author: "u-1" }) },
 * ]
 * const post = Query.fields<{ readonly title: string }>()
 * const authors = Query.where(Query.make(), Query.exists("posts", post.contains("title", "Engine")))
 * console.log(Read.evaluate(People, instances, {}, authors).map((row) => row.name))
 * // → [ 'Ada' ]
 * ```
 *
 * @category evaluation
 * @since 0.1.0
 */
export function evaluate<Rd extends Any>(
  read: Rd,
  instances: Iterable<Stored>,
  params: ParamsOf<Rd>,
  query: Query.Query<RowOf<Rd>>,
  options?: ScopedOptions,
): globalThis.Array<RowOf<Rd>>;
export function evaluate(
  read: Any,
  instances: Iterable<Stored>,
  params: AnyParams,
  query: Query.Query<never>,
  options: ScopedOptions = {},
): globalThis.Array<unknown> {
  const locales = options.locales ?? [];
  const all = Array.fromIterable(instances);
  const extent = Array.map(read.ontology.extent(read.type), (type) => type.name);
  const rows: globalThis.Array<unknown> = Array.map(
    Array.filter(all, (stored) => Array.contains(extent, stored.instance.type)),
    (stored) => rowOf(read, stored, locales),
  );
  return Query.run(narrowed(read, params, query, Option.fromUndefinedOr(options.tenant)), rows, {
    resolve: resolverOf(read.ontology, all, locales),
  });
}

/**
 * Answers a read through its implementation in context: the rows of the
 * read's extent that match both its own filter for `params` and `query`,
 * sorted and windowed by `query`, with translatable fields in the locales
 * `options` prefers. It runs in `Tenancy.CurrentTenant` (`TENANT-001`): the
 * implementation receives the query {@link narrow} confines to it, so no row
 * and no relationship walk reaches another tenant's instance. A read of a
 * tenant-scoped type with no tenant in scope fails `CrossTenantAccess`
 * (naming the read) and runs nothing.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Ontology, Read, Tenancy, Transaction, Type } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Query from "@thomasfosterau/effect-ext/Query"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Note = Type.make("Note", { fields: { text: Schema.String, ...Tenancy.fields } })
 * const ontology = Ontology.make([Note])
 * class Write extends Schema.TaggedClass<Write>()("Write", { text: Schema.String }) {}
 * const Notes = Aggregate.forRoot(Note, {
 *   partition: Aggregate.partition(ontology, { roots: [Note] }),
 *   id: Schema.String,
 *   events: [],
 * }).creates(Write, ({ text }) => Effect.succeed(Decision.accept(Type.of(Note, { text, tenantId: "" }))))
 * const AllNotes = Read.make("AllNotes", { ontology, type: Note })
 *
 * const program = Effect.gen(function* () {
 *   yield* Transaction.atomically(Aggregate.execute(Notes, "n-1", new Write({ text: "ours" })))
 *   yield* Transaction.atomically(Aggregate.execute(Notes, "n-2", new Write({ text: "theirs" }))).pipe(
 *     Tenancy.withTenant("globex"),
 *   )
 *   return yield* Read.run(AllNotes, {}, Query.make())
 * }).pipe(Tenancy.withTenant("acme"))
 *
 * const backend = Testing.reads(AllNotes).pipe(
 *   Layer.provideMerge(Testing.repository(Notes)),
 *   Layer.provideMerge(Testing.layer),
 * )
 * const rows = Effect.runSync(program.pipe(Effect.provide(backend)))
 * deepStrictEqual(rows.map((row) => row.text), ["ours"])
 * ```
 *
 * @category running
 * @since 0.1.0
 */
export const run = <
  Name extends string,
  T extends Type.Any,
  P extends Schema.Struct.Fields,
  C extends Record.ReadonlyRecord<string, Computed<unknown>>,
>(
  read: Read<Name, T, P, C>,
  params: Schema.Struct.Type<P>,
  query: Query.Query<Row<RowFields<T, C>>>,
  options?: RunOptions,
): Effect.Effect<
  ReadonlyArray<Row<RowFields<T, C>>>,
  TransientFailure | CrossTenantAccess,
  For<Name>
> =>
  Effect.gen(function* () {
    const tenant = Option.map(yield* Effect.serviceOption(CurrentTenant), ({ id }) => id);
    if (Option.isNone(tenant) && isTenantScoped(read.type)) {
      return yield* new CrossTenantAccess({ aggregate: read.name, id: "" });
    }
    const implementation = yield* read.Implementation;
    const locales: ScopedOptions = Option.match(Option.fromUndefinedOr(options?.locales), {
      onNone: () => ({}),
      onSome: (preferred) => ({ locales: preferred }),
    });
    const scoped: ScopedOptions = Option.match(tenant, {
      onNone: () => locales,
      onSome: (id) => ({ ...locales, tenant: id }),
    });
    return yield* implementation.run(params, narrow(read, params, query, tenant), scoped);
  });
