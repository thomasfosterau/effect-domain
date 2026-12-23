/**
 * Alchemy Domain classes for effect-domain's messages, and conversions of
 * their values both ways. A message here is a tagged struct schema, such as a
 * `Schema.TaggedClass`: its Alchemy class has the same tag and the same field
 * schemas, so a value converts by encoding with one and decoding with the
 * other.
 *
 * @since 0.1.0
 */
import * as AlchemyEvent from "@alchemy.run/domain/Event";
import { DeclarationError } from "@thomasfosterau/effect-domain/Errors";
import type { Tagged } from "@thomasfosterau/effect-domain/Aggregate";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";

/**
 * A command or event schema that carries its fields, `_tag` among them, as a
 * `Schema.TaggedClass` or a `Schema.TaggedStruct` does.
 *
 * @category models
 * @since 0.1.0
 */
export type Message<T extends Tagged = Tagged> = Schema.Codec<T, unknown> & {
  readonly fields: Schema.Struct.Fields;
};

/**
 * The tag of a message's values.
 *
 * @category type-level
 * @since 0.1.0
 */
export type TagOf<M extends Message> = M["Type"]["_tag"];

/**
 * A message's fields without its `_tag`: what its Alchemy class declares.
 *
 * @category type-level
 * @since 0.1.0
 */
export type FieldsOf<M extends Message> = Omit<M["fields"], "_tag">;

/**
 * The tag `schema` declares on its `_tag` field. Throws `DeclarationError`
 * when it declares no string literal there.
 *
 * @category getters
 * @since 0.1.0
 */
export const tagOf = (schema: Message): string =>
  Option.getOrThrowWith(
    Option.flatMap(Record.get(schema.fields, "_tag"), (field) => {
      const { ast } = field;
      return SchemaAST.isLiteral(ast) && Predicate.isString(ast.literal)
        ? Option.some(ast.literal)
        : Option.none();
    }),
    () =>
      new DeclarationError({
        type: schema.ast._tag,
        message: "an Alchemy message needs a schema with a string literal `_tag` field",
      }),
  );

/**
 * The fields the Alchemy class of `schema` declares: all but `_tag`.
 *
 * @category getters
 * @since 0.1.0
 */
export const fieldsOf = (schema: Message): Schema.Struct.Fields =>
  Record.remove(schema.fields, "_tag");

const events = new WeakMap<Message, AlchemyEvent.Any>();

/**
 * The Alchemy event class for one of an aggregate's events: the same tag and
 * fields. The same schema always gives the same class, as an Alchemy model
 * requires of an event two aggregates share. Throws `DeclarationError` when
 * the schema has no literal `_tag`.
 *
 * @example
 * ```ts
 * import { AlchemyMessage } from "@thomasfosterau/effect-domain-alchemy"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 *
 * const AlchemyOpened = AlchemyMessage.event(Opened)
 * strictEqual(AlchemyOpened.tag, "Opened")
 * strictEqual(AlchemyMessage.event(Opened), AlchemyOpened)
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const event = <M extends Message>(
  schema: M,
): AlchemyEvent.EventClass<TagOf<M>, FieldsOf<M>> => {
  const made = Option.getOrElse(Option.fromUndefinedOr(events.get(schema)), () => {
    const fresh = AlchemyEvent.make(tagOf(schema), fieldsOf(schema));
    events.set(schema, fresh);
    return fresh;
  });
  // SAFETY: `made` was built from `schema`'s own tag and fields, which `TagOf` and `FieldsOf` read from its type.
  return made as unknown as AlchemyEvent.EventClass<TagOf<M>, FieldsOf<M>>;
};

/** `make(key)`, built once per key. */
const memoize = <K extends object, V>(make: (key: K) => V): ((key: K) => V) => {
  const cache = new WeakMap<K, V>();
  return (key) =>
    Option.getOrElse(Option.fromUndefinedOr(cache.get(key)), () => {
      const made = make(key);
      cache.set(key, made);
      return made;
    });
};

/** Encodes a value with a message's fields alone, built once per message. */
const encodeFields = memoize((from: Message) =>
  Schema.encodeUnknownEffect(
    // SAFETY: the fields are a message's, which needs no services, as `Message` (a `Codec` with none) states.
    Schema.Struct(from.fields) as unknown as Schema.Codec<unknown, unknown>,
  ),
);

/**
 * Re-make `value` as a value of `to`: encode it with the fields `from` and
 * `to` share, then decode the result with `to`. A value that is not one of
 * `from`'s is a defect.
 */
const transcode = <B>(from: Message, to: Schema.Codec<B, unknown>) => {
  const encode = encodeFields(from);
  const decode = Schema.decodeUnknownEffect(to);
  return (value: Tagged): Effect.Effect<B> =>
    encode(value).pipe(Effect.flatMap(decode), Effect.orDie);
};

/**
 * Convert a value of `schema`, such as an event a handler decided, to a value
 * of its Alchemy class from {@link event}, which is what an Alchemy aggregate
 * commits. Dies when `value` is not a valid value of `schema`.
 *
 * @example
 * ```ts
 * import { AlchemyMessage } from "@thomasfosterau/effect-domain-alchemy"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { ok } from "node:assert"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 *
 * const converted = Effect.runSync(AlchemyMessage.toAlchemy(Opened)(new Opened({ owner: "ada" })))
 * ok(converted instanceof AlchemyMessage.event(Opened))
 * ```
 *
 * @category conversions
 * @since 0.1.0
 */
export const toAlchemy = <M extends Message>(
  schema: M,
): ((value: M["Type"]) => Effect.Effect<InstanceType<ReturnType<typeof event<M>>>>) =>
  // SAFETY: the event class has `schema`'s fields, which need no services, as `Message` (a `Codec` with none) states.
  transcode(schema, event(schema) as unknown as Schema.Codec<never, unknown>);

/**
 * Convert an Alchemy value with `schema`'s tag and fields, such as a command
 * an Alchemy aggregate received or an event a view folds, back to a value of
 * `schema`. Dies when `value` does not have `schema`'s fields.
 *
 * @example
 * ```ts
 * import { AlchemyMessage } from "@thomasfosterau/effect-domain-alchemy"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { ok } from "node:assert"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 * const AlchemyOpened = AlchemyMessage.event(Opened)
 *
 * const converted = Effect.runSync(AlchemyMessage.toDomain(Opened)(new AlchemyOpened({ owner: "ada" })))
 * ok(converted instanceof Opened)
 * ```
 *
 * @category conversions
 * @since 0.1.0
 */
export const toDomain = <M extends Message>(
  schema: M,
): ((value: Tagged) => Effect.Effect<M["Type"]>) => transcode(schema, schema);
