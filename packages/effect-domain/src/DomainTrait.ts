/**
 * Traits for Alchemy Domain aggregates: fields a type includes, with the
 * commands and events that change them, written as Alchemy's `decide` and
 * `evolve` (ADR-0011, ADR-0016). `DomainOntology.on(...).trait` joins them to an
 * aggregate. Experimental. It imports Alchemy, an optional peer, so it is a
 * subpath only.
 *
 * @since 0.3.0
 */
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import type * as Command from "@alchemy.run/domain/Command";
import * as Array from "effect/Array";
import * as Record from "effect/Record";
import type * as Schema from "effect/Schema";
import { field } from "./Read.ts";
import type * as Read from "./Read.ts";
import type * as Trait from "./Trait.ts";

/**
 * The member of a union of commands or events named `Tag`.
 *
 * @category type-level
 * @since 0.3.0
 */
export type Tagged<Members, Tag> = Extract<Members, { readonly tag: Tag }>;

/**
 * The events the commands of a trait record.
 *
 * @category type-level
 * @since 0.3.0
 */
export type EventsOf<Commands extends ReadonlyArray<Command.Any>> =
  Commands[number]["events"][number];

/**
 * How a trait decides each of its commands: from the trait's fields on the
 * instance, to events or a rejection, as an Alchemy aggregate's `decide` does.
 *
 * @category models
 * @since 0.3.0
 */
export type Decide<
  Fields extends Schema.Struct.Fields,
  Commands extends ReadonlyArray<Command.Any>,
> = {
  readonly [Tag in Commands[number]["tag"]]: (
    instance: Trait.Including<Fields>,
    command: AlchemyAggregate.InstanceOf<Tagged<Commands[number], Tag>>,
    context: AlchemyAggregate.DecideContext<string>,
  ) => AlchemyAggregate.Decision<Tagged<Commands[number], Tag>>;
};

/**
 * How a trait folds each of its events into an instance.
 *
 * @category models
 * @since 0.3.0
 */
export type Evolve<
  Fields extends Schema.Struct.Fields,
  Commands extends ReadonlyArray<Command.Any>,
> = {
  readonly [Tag in EventsOf<Commands>["tag"]]: (
    instance: Trait.Including<Fields>,
    event: AlchemyAggregate.InstanceOf<Tagged<EventsOf<Commands>, Tag>>,
    envelope: AlchemyAggregate.Envelope,
  ) => Trait.Including<Fields>;
};

/**
 * Any trait {@link make} makes.
 *
 * @category models
 * @since 0.3.0
 */
export interface Any extends Trait.Any {
  readonly commands: ReadonlyArray<Command.Any>;
}

/**
 * A trait whose commands and events are Alchemy Domain's. `Type.make`'s
 * `traits` takes it, as it takes one from `Trait.make`.
 *
 * @category models
 * @since 0.3.0
 */
export interface DomainTrait<
  Name extends string,
  Fields extends Schema.Struct.Fields,
  Commands extends ReadonlyArray<Command.Any>,
  Computed extends Record.ReadonlyRecord<string, Read.Computed<unknown>>,
> extends Any {
  readonly name: Name;
  readonly fields: Fields;
  /** To list in the `commands` of each aggregate whose types include the trait. */
  readonly commands: Commands;
  readonly decide: Decide<Fields, Commands>;
  readonly evolve: Evolve<Fields, Commands>;
  readonly computed: Computed;
}

/**
 * Declare a trait: the `fields` it adds to each type that includes it, the
 * `commands` that change them, and how each is decided and each event folded.
 * An instance may not exist, or be of a type without the trait, so its commands
 * list `DomainErrors.AggregateNotFound` in `rejects`, and `CommandNotApplicable`
 * for an aggregate whose types don't all include it. `computed` is as in
 * `Trait.make`.
 *
 * @example
 * ```ts
 * import * as Domain from "@alchemy.run/domain"
 * import { Type } from "@thomasfosterau/effect-domain"
 * import { AggregateNotFound } from "@thomasfosterau/effect-domain/DomainErrors"
 * import * as DomainTrait from "@thomasfosterau/effect-domain/DomainTrait"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * class Starred extends Domain.Event("Starred", {}) {}
 * class Star extends Domain.Command("Star", {
 *   input: { id: Schema.String },
 *   events: [Starred],
 *   rejects: [AggregateNotFound],
 * }) {}
 *
 * const Starrable = DomainTrait.make("Starrable", {
 *   fields: { stars: Schema.Int },
 *   commands: [Star],
 *   decide: { Star: () => [new Starred({})] },
 *   evolve: { Starred: (item) => Type.patch(item, { stars: item.fields.stars + 1 }) },
 * })
 *
 * const Note = Type.make("Note", { fields: { text: Schema.String }, traits: [Starrable] })
 * deepStrictEqual(Object.keys(Note.fields), ["stars", "text"])
 * ```
 *
 * @category constructors
 * @since 0.3.0
 */
export const make = <
  const Name extends string,
  const Fields extends Schema.Struct.Fields,
  const Commands extends ReadonlyArray<Command.Any>,
  const Computed extends Record.ReadonlyRecord<string, Read.Computed<unknown>> =
    Record.ReadonlyRecord<string, never>,
>(
  name: Name,
  options: {
    readonly fields: Fields;
    readonly commands: Commands;
    readonly decide: Decide<Fields, Commands>;
    readonly evolve: Evolve<Fields, Commands>;
    computed?(make: Read.Field<Schema.Struct.Type<Fields>>): Computed;
  },
): DomainTrait<Name, Fields, Commands, Read.Known<Computed>> => {
  const { fields, commands, decide, evolve } = options;
  return {
    name,
    fields,
    commands,
    decide,
    evolve,
    // SAFETY: an Alchemy event is a codec of its instances, whose types `Command.Any` erases.
    events: Array.dedupe(
      Array.flatMap(commands, ({ events }) => events),
    ) as unknown as Any["events"],
    // The kernel's own commands: an Alchemy aggregate handles this trait's instead.
    handlers: [],
    // SAFETY: `Known` only drops what a missing `computed` infers.
    computed: (options.computed === undefined
      ? Record.empty()
      : options.computed(field)) as Read.Known<Computed>,
  };
};
