/**
 * Traits: behaviour a library or an application ships for types to include
 * (ADR-0011). A trait declares fields, the commands that change them and
 * computed fields for reads; a type that includes it gains them, and its
 * commands join the aggregate the type belongs to. A trait is not a type: it has no instances and no extent.
 *
 * @since 0.1.0
 */
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import type { HandlerContext, MessageSchema, Tagged } from "./Aggregate.ts";
import type * as Decision from "./Decision.ts";
import type * as OpenStatement from "./OpenStatement.ts";
import { field } from "./Read.ts";
import type * as Read from "./Read.ts";

/**
 * What a trait's handler sees of an instance of a type that includes it: the
 * instance type's name, the trait's fields and the open statements. The
 * instance's other fields are there at runtime, but the handler can't change
 * them: only the trait's fields and the statements of the state it returns
 * are kept.
 *
 * @category models
 * @since 0.1.0
 */
export interface Including<Fields extends Schema.Struct.Fields> {
  readonly type: string;
  readonly fields: Schema.Struct.Type<Fields>;
  readonly statements: OpenStatement.Statements;
}

/**
 * One command a trait handles, with its types erased. A trait's rejections
 * are tagged values, as its commands and events are.
 *
 * @category models
 * @since 0.1.0
 */
export interface Handler<out Rejection extends Tagged = Tagged> {
  readonly command: MessageSchema<Tagged>;
  decide(
    instance: Including<Schema.Struct.Fields>,
    command: Tagged,
    context: HandlerContext<unknown>,
  ): Effect.Effect<Decision.Decision<Including<Schema.Struct.Fields>, Tagged>, Rejection>;
}

/**
 * Any trait.
 *
 * @category models
 * @since 0.1.0
 */
export interface Any {
  readonly name: string;
  readonly fields: Schema.Struct.Fields;
  readonly events: ReadonlyArray<MessageSchema<Tagged>>;
  readonly handlers: ReadonlyArray<Handler>;
  readonly computed: Record.ReadonlyRecord<string, Read.Computed<unknown>>;
}

/**
 * A trait. Build one with {@link make} and register its commands with
 * {@link Trait.handles}; include it with `Type.make`'s `traits`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Trait<
  in out Name extends string,
  in out Fields extends Schema.Struct.Fields,
  in out Event extends Tagged,
  out Command extends Tagged,
  out Rejection extends Tagged,
  out Computed extends Record.ReadonlyRecord<string, Read.Computed<unknown>> =
    Record.ReadonlyRecord<string, never>,
> extends Any {
  readonly name: Name;
  readonly fields: Fields;
  readonly events: ReadonlyArray<MessageSchema<Event>>;
  readonly handlers: ReadonlyArray<Handler<Rejection>>;
  /** Computed fields every read of an including type adds to its rows. */
  readonly computed: Computed;
  /** A type-level marker of the commands and rejections; never present at runtime. */
  readonly "~commands"?: { readonly command: Command; readonly rejection: Rejection };

  /**
   * Register a command on every instance of a type that includes this trait.
   * A command the type (or a type nearer the instance) declares itself
   * overrides it.
   */
  handles<C extends Tagged, R extends Tagged = never>(
    command: MessageSchema<C>,
    decide: (
      instance: Including<Fields>,
      command: C,
      context: HandlerContext<unknown>,
    ) => Effect.Effect<Decision.Decision<Including<Fields>, Event>, R>,
  ): Trait<Name, Fields, Event, Command | C, Rejection | R, Computed>;
}

/**
 * The commands a trait handles; distributes over a union of traits.
 *
 * @category type-level
 * @since 0.1.0
 */
export type CommandOf<T> = T extends {
  readonly "~commands"?: { readonly command: infer C extends Tagged; readonly rejection: infer _R };
}
  ? C
  : never;

/**
 * The rejections a trait's handlers can fail with; distributes over a union
 * of traits.
 *
 * @category type-level
 * @since 0.1.0
 */
export type RejectionOf<T> = T extends {
  readonly "~commands"?: { readonly command: infer _C; readonly rejection: infer R };
}
  ? R
  : never;

/**
 * The events a trait's handlers can emit; distributes over a union of traits.
 *
 * @category type-level
 * @since 0.1.0
 */
export type EventOf<T> = T extends { readonly events: ReadonlyArray<MessageSchema<infer E>> }
  ? E
  : never;

const build = <
  Name extends string,
  Fields extends Schema.Struct.Fields,
  Event extends Tagged,
  Command extends Tagged,
  Rejection extends Tagged,
  Computed extends Record.ReadonlyRecord<string, Read.Computed<unknown>>,
>(
  definition: Pick<
    Trait<Name, Fields, Event, Command, Rejection, Computed>,
    "name" | "fields" | "events" | "computed"
  >,
  handlers: ReadonlyArray<Handler<Rejection>>,
): Trait<Name, Fields, Event, Command, Rejection, Computed> => {
  const hasFields = Schema.is(Schema.toType(Schema.Struct(definition.fields)));
  const includes = (instance: Including<Schema.Struct.Fields>): instance is Including<Fields> =>
    hasFields(instance.fields);
  return {
    ...definition,
    handlers,
    handles: <C extends Tagged, R extends Tagged>(
      command: MessageSchema<C>,
      decide: (
        instance: Including<Fields>,
        command: C,
        context: HandlerContext<unknown>,
      ) => Effect.Effect<Decision.Decision<Including<Fields>, Event>, R>,
    ) => {
      const is = Schema.is(command);
      return build<Name, Fields, Event, Command | C, Rejection | R, Computed>(definition, [
        ...handlers,
        {
          command,
          decide: (instance, input, context) =>
            is(input) && includes(instance)
              ? decide(instance, input, context)
              : // The kernel registers a trait's handler only for its own command,
                // on types that include the trait.
                Effect.die(`${definition.name} cannot decide ${input._tag} on a ${instance.type}`),
        },
      ]);
    },
  };
};

/**
 * Declare a trait with the `fields` it adds to every type that includes it
 * and the `events` its handlers may emit, and the `computed` fields (built
 * with the `field` it receives, over the trait's fields) every read of an including type
 * adds to its rows. Its fields may carry field roles
 * and correspondences, which each encoding treats as the including type's
 * own; a type that would get one field from two traits, or from a trait and
 * its own declaration, throws `DeclarationError` when it is declared.
 *
 * @example
 * ```ts
 * import { Decision, Trait, Type } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * class Published extends Schema.TaggedClass<Published>()("Published", { at: Schema.String }) {}
 * class Publish extends Schema.TaggedClass<Publish>()("Publish", { at: Schema.String }) {}
 *
 * const Publication = Trait.make("Publication", {
 *   fields: { publishedAt: Schema.optionalKey(Schema.String) },
 *   events: [Published],
 * }).handles(Publish, (instance, { at }) =>
 *   Effect.succeed(Decision.accept(Type.patch(instance, { publishedAt: at }), [new Published({ at })])),
 * )
 *
 * const Article = Type.make("Article", { fields: { title: Schema.String }, traits: [Publication] })
 * deepStrictEqual(Object.keys(Article.fields), ["publishedAt", "title"])
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export function make<
  const Name extends string,
  const Fields extends Schema.Struct.Fields,
  const Events extends ReadonlyArray<MessageSchema<Tagged>> = readonly [],
  const Computed extends Record.ReadonlyRecord<string, Read.Computed<unknown>> =
    Record.ReadonlyRecord<string, never>,
>(
  name: Name,
  options: {
    readonly fields: Fields;
    readonly events?: Events;
    computed?(make: Read.Field<Schema.Struct.Type<Fields>>): Computed;
  },
): Trait<Name, Fields, Events[number]["Type"], never, never, Read.Known<Computed>>;
export function make(
  name: string,
  options: {
    readonly fields: Schema.Struct.Fields;
    readonly events?: ReadonlyArray<MessageSchema<Tagged>>;
    computed?(make: Read.Field<never>): Record.ReadonlyRecord<string, Read.Computed<unknown>>;
  },
): Any {
  return build(
    {
      name,
      fields: options.fields,
      events: options.events ?? [],
      computed: options.computed === undefined ? Record.empty() : options.computed(field),
    },
    [],
  );
}
