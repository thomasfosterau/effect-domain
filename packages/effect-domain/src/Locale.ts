/**
 * Locales: an instance's translatable fields in more than one language
 * (ADR-0012). Its declared fields hold them in its base locale, and each
 * other locale is a facet sharing the instance's id, history and version.
 * Experimental: the API may change in any release.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { LanguageRange, LanguageTag } from "@thomasfosterau/effect-ext/Langtag";
import { UnknownLocale } from "./Errors.ts";
import * as FieldRole from "./FieldRole.ts";
import type * as Type from "./Type.ts";

/**
 * A well-formed BCP 47 language tag in canonical case, effect-ext's
 * `LanguageTag`.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Tag = LanguageTag.LanguageTag;

/**
 * @category models
 * @since 0.1.0
 */
export type Tag = typeof Tag.Type;

/**
 * Parses a tag in any case to its canonical form; `None` when it is not
 * well-formed.
 *
 * @category constructors
 * @since 0.1.0
 */
export const parse: (tag: string) => Option.Option<Tag> = LanguageTag.parse;

/**
 * How a locale was translated.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Method = Schema.Literals(["human", "machine"]);

/**
 * @category models
 * @since 0.1.0
 */
export type Method = typeof Method.Type;

/**
 * Where a facet's text came from: the locale it translates, that locale's
 * revision when it was translated, and how.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Lineage = Schema.Struct({
  source: Tag,
  sourceRevision: Schema.Int,
  method: Method,
});

/**
 * @category models
 * @since 0.1.0
 */
export type Lineage = typeof Lineage.Type;

/**
 * One locale's translatable fields. A field it lacks is served from the base
 * locale. `revision` counts the writes to this locale.
 *
 * @category models
 * @since 0.1.0
 */
export interface Facet {
  readonly fields: Record.ReadonlyRecord<string, unknown>;
  readonly revision: number;
  readonly lineage: Option.Option<Lineage>;
}

/**
 * An instance's locales: the `base` its declared fields are written in, that
 * locale's `revision`, and a facet for every other locale.
 *
 * @category models
 * @since 0.1.0
 */
export interface Localisation {
  readonly base: Tag;
  readonly revision: number;
  readonly facets: Record.ReadonlyRecord<Tag, Facet>;
}

/**
 * The schema of an instance's localisation for a type whose translatable
 * fields are `fields`: each facet holds some of them, decoded by their own
 * schemas.
 *
 * @category schemas
 * @since 0.1.0
 */
export const schemaFor = (fields: Schema.Struct.Fields): Schema.Codec<Localisation, unknown> =>
  Schema.Struct({
    base: Tag,
    revision: Schema.Int,
    facets: Schema.Record(
      Tag,
      Schema.Struct({
        fields: Schema.Struct(
          Record.map(fields, (schema) => Schema.optionalKey(Schema.toType(schema))),
        ),
        revision: Schema.Int,
        lineage: Schema.Option(Lineage),
      }),
    ),
  });

/**
 * The keys of `Fields` marked translatable.
 *
 * @category type-level
 * @since 0.1.0
 */
export type TranslatableKeys<Fields extends Schema.Struct.Fields> = FieldRole.KeysWith<
  Fields,
  "translatable"
>;

/**
 * Values for some of `T`'s translatable fields.
 *
 * @category type-level
 * @since 0.1.0
 */
export type Patch<T extends Type.Any> = Partial<
  Pick<Type.FieldsOf<T>, TranslatableKeys<T["fields"]> & keyof Type.FieldsOf<T>>
>;

/**
 * The names of `type`'s translatable fields.
 *
 * @category getters
 * @since 0.1.0
 */
export const translatable = (type: Type.Any): ReadonlyArray<string> =>
  FieldRole.fieldsWith(type, "translatable");

/**
 * The locales `instance` carries, its base first; none before its first
 * locale is written.
 *
 * @category getters
 * @since 0.1.0
 */
export const locales = (instance: Type.Instance<Type.Any>): ReadonlyArray<Tag> =>
  Option.match(Option.fromNullishOr(instance.localisation), {
    onNone: () => [],
    onSome: ({ base, facets }) => [base, ...Record.keys(facets)],
  });

const revisionOf = (localisation: Localisation, tag: Tag): Option.Option<number> =>
  tag === localisation.base
    ? Option.some(localisation.revision)
    : Option.map(Record.get(localisation.facets, tag), (facet) => facet.revision);

/**
 * How {@link patch} records a translation: the locale it was translated
 * from, and how.
 *
 * @category models
 * @since 0.1.0
 */
export interface Translated {
  readonly from: Tag;
  readonly method: Method;
}

/**
 * `instance` with some of `type`'s translatable fields written in `tag`: in
 * its declared fields when `tag` is its base locale (the first locale written
 * becomes the base), otherwise in that locale's facet. Either way the
 * locale's revision moves on, so translations of it become stale. Keys that
 * are not translatable fields of `type` are left out, and the values are
 * taken as already valid, as `Type.patch`'s are.
 *
 * With `translated`, a facet records its lineage: the source locale and its
 * current revision. Fails `UnknownLocale` when the instance doesn't carry
 * that source. Without it, a facet keeps the lineage it had. The base locale
 * has no lineage, so `translated` is ignored for it.
 *
 * Change translatable fields through `patch` rather than `Type.patch` or
 * `FieldRole.update`, which don't move a revision on.
 *
 * @example
 * ```ts
 * import { FieldRole, Locale, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual, strictEqual } from "node:assert"
 *
 * const Note = Type.make("Note", {
 *   fields: { title: FieldRole.translatable(Schema.String), words: Schema.Number },
 * })
 * const en = Locale.Tag.make("en")
 * const fr = Locale.Tag.make("fr")
 *
 * const note = Effect.runSync(
 *   Effect.gen(function* () {
 *     const written = yield* Locale.patch(Note, Type.of(Note, { title: "Tea", words: 3 }), en, {})
 *     return yield* Locale.patch(Note, written, fr, { title: "Thé" }, { from: en, method: "human" })
 *   }),
 * )
 * deepStrictEqual(Locale.locales(note), ["en", "fr"])
 * strictEqual(Locale.resolve(note, ["fr-CA"]).fields.title, "Thé")
 * ```
 *
 * @category combinators
 * @since 0.1.0
 */
export function patch<T extends Type.Any, I extends Type.Instance<Type.Any>>(
  type: T,
  instance: I,
  tag: Tag,
  values: Patch<T>,
  translated?: Translated,
): Effect.Effect<I, UnknownLocale>;
export function patch(
  type: Type.Any,
  instance: Type.Instance<Type.Any>,
  tag: Tag,
  values: Record.ReadonlyRecord<string, unknown>,
  translated?: Translated,
): Effect.Effect<Type.Instance<Type.Any>, UnknownLocale> {
  const own = Record.filter(values, (_, field) => Array.contains(translatable(type), field));
  const current = Option.getOrElse(
    Option.fromNullishOr(instance.localisation),
    (): Localisation => ({ base: tag, revision: -1, facets: {} }),
  );
  if (tag === current.base) {
    return Effect.succeed({
      ...instance,
      fields: { ...instance.fields, ...own },
      localisation: { ...current, revision: current.revision + 1 },
    });
  }
  const recorded: Effect.Effect<Option.Option<Lineage>, UnknownLocale> = translated === undefined
    ? Effect.succeed(Option.flatMap(Record.get(current.facets, tag), (facet) => facet.lineage))
    : Option.match(revisionOf(current, translated.from), {
        onNone: () =>
          Effect.fail(
            new UnknownLocale({
              type: instance.type,
              locale: translated.from,
              message: `${instance.type} carries no ${translated.from} text to translate from`,
            }),
          ),
        onSome: (sourceRevision) =>
          Effect.succeedSome({
            source: translated.from,
            sourceRevision,
            method: translated.method,
          }),
      });
  return Effect.map(recorded, (lineage) => {
    const facet = Record.get(current.facets, tag);
    return {
      ...instance,
      localisation: {
        ...current,
        facets: Record.set(current.facets, tag, {
          fields: {
            ...Option.match(facet, { onNone: () => ({}), onSome: ({ fields }) => fields }),
            ...own,
          },
          revision: Option.match(facet, {
            onNone: () => 0,
            onSome: (field) => field.revision + 1,
          }),
          lineage,
        }),
      },
    };
  });
}

/**
 * One stale locale of an instance: its source has been written since it was
 * translated.
 *
 * @category models
 * @since 0.1.0
 */
export interface Stale {
  readonly locale: Tag;
  readonly source: Tag;
  /** The source's revision the locale was translated from. */
  readonly sourceRevision: number;
  /** The source's revision now. */
  readonly currentRevision: number;
}

/**
 * The locales of `instance` whose source has moved on since they were
 * translated, in the order the instance carries them. A locale without
 * lineage, or whose source the instance no longer carries, is never stale.
 *
 * @category getters
 * @since 0.1.0
 */
export const stale = (instance: Type.Instance<Type.Any>): ReadonlyArray<Stale> =>
  Option.match(Option.fromNullishOr(instance.localisation), {
    onNone: () => [],
    onSome: (localisation) =>
      Array.getSomes(
        Array.map(Record.toEntries(localisation.facets), ([locale, facet]) =>
          Option.flatMap(facet.lineage, ({ source, sourceRevision }) =>
            Option.flatMap(revisionOf(localisation, source), (currentRevision) =>
              currentRevision > sourceRevision
                ? Option.some({ locale, source, sourceRevision, currentRevision })
                : Option.none(),
            ),
          ),
        ),
      ),
  });

/**
 * Whether `instance`'s `tag` locale is stale.
 *
 * @category predicates
 * @since 0.1.0
 */
export const isStale = (instance: Type.Instance<Type.Any>, tag: Tag): boolean =>
  Array.some(stale(instance), (each) => each.locale === tag);

/**
 * An instance's declared fields as one locale serves them, and that locale.
 *
 * @category models
 * @since 0.1.0
 */
export interface Resolved<Fields> {
  /** The locale served; `None` for an instance no locale has been written for. */
  readonly locale: Option.Option<Tag>;
  readonly fields: Fields;
}

/**
 * `instance`'s declared fields in the first locale of `preferences` it
 * carries: each preference by RFC 4647 lookup (the exact tag, then its
 * prefixes: `de-CH` then `de`), and its base locale when none matches. A
 * translatable field the chosen facet lacks is served from the base locale.
 *
 * @category getters
 * @since 0.1.0
 */
export const resolve = <I extends Type.Instance<Type.Any>>(
  instance: I,
  preferences: ReadonlyArray<string>,
): Resolved<I["fields"]> =>
  Option.match(Option.fromNullishOr(instance.localisation), {
    onNone: () => ({ locale: Option.none(), fields: instance.fields }),
    onSome: (localisation) => {
      const served = Option.getOrElse(
        LanguageRange.lookup(preferences, locales(instance)),
        () => localisation.base,
      );
      return {
        locale: Option.some(served),
        fields: Option.match(Record.get(localisation.facets, served), {
          onNone: () => instance.fields,
          onSome: (facet) => ({ ...instance.fields, ...facet.fields }),
        }),
      };
    },
  });
