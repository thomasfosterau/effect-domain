/**
 * An effect-domain aggregate as an Alchemy Domain aggregate. effect-domain
 * decides the next state; Alchemy derives state by folding events. The
 * converted aggregate bridges them with one more event: after the domain's
 * own events, each accepted command records `<Name>Recorded`, carrying the
 * state the handler decided, and `evolve` takes the state from it.
 *
 * @since 0.1.0
 */
import * as AlchemyCommand from "@alchemy.run/domain/Command";
import * as AlchemyAggregateModule from "@alchemy.run/domain/Aggregate";
import * as AlchemyEvent from "@alchemy.run/domain/Event";
import type * as AlchemyRejection from "@alchemy.run/domain/Rejection";
import type { Annotations } from "@alchemy.run/domain/Annotations";
import * as Aggregate from "@thomasfosterau/effect-domain/Aggregate";
import * as Decision from "@thomasfosterau/effect-domain/Decision";
import {
  AggregateAlreadyExists,
  AggregateNotFound,
  CommandNotApplicable,
  CrossTenantAccess,
  DeclarationError,
  FieldRoleViolated,
  InstanceArchived,
  RelationshipOutOfRange,
} from "@thomasfosterau/effect-domain/Errors";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";
import * as AlchemyMessage from "./AlchemyMessage.ts";

/**
 * The kernel's own rejections, which every converted command declares: a
 * missing or taken instance, a command its instance type does not handle,
 * another tenant's instance, an archived one, a field role a handler broke,
 * and a relationship target out of range.
 *
 * @category models
 * @since 0.1.0
 */
export type KernelRejection =
  | AggregateNotFound
  | AggregateAlreadyExists
  | CommandNotApplicable
  | CrossTenantAccess
  | InstanceArchived
  | FieldRoleViolated
  | RelationshipOutOfRange;

const kernelRejections = [
  AggregateNotFound,
  AggregateAlreadyExists,
  CommandNotApplicable,
  CrossTenantAccess,
  InstanceArchived,
  FieldRoleViolated,
  RelationshipOutOfRange,
] as const;

/** `Schema.Top` without its construct signature, which a class declares for itself. */
type SchemaWithoutNew = Omit<Schema.Top, never>;

/**
 * A rejection class whose values are `Rejection`, as an Alchemy command
 * declares it in `rejects`.
 *
 * @category models
 * @since 0.1.0
 */
export interface RejectionClass<Rejection extends Aggregate.Tagged> extends SchemaWithoutNew {
  new (...args: globalThis.Array<unknown>): Rejection;
}

/**
 * The Alchemy command class of one effect-domain command: addressed by the
 * aggregate's id, able to record any of its events, and rejecting with any of
 * its rejections.
 *
 * @category models
 * @since 0.1.0
 */
export interface CommandClass<
  Command extends Aggregate.Tagged,
  Rejection extends Aggregate.Tagged,
> extends SchemaWithoutNew {
  readonly Type: Command & { readonly id: string };
  readonly kind: "Command";
  readonly annotations: Annotations;
  readonly tag: Command["_tag"];
  readonly events: ReadonlyArray<AlchemyEvent.Any>;
  readonly rejects: ReadonlyArray<RejectionClass<Rejection>>;
  readonly reply: undefined;
  readonly middleware: readonly [];
  readonly rpc: Rpc.Any;
  new (...args: globalThis.Array<unknown>): Command & { readonly id: string };
}

/**
 * An event's data as its Alchemy class holds it: the event's fields, without
 * its class's methods or the type-only `brand` a branded class declares.
 *
 * @category type-level
 * @since 0.1.0
 */
export type DataOf<Event> = {
  readonly [
    K in keyof Event as K extends "brand"
      ? never
      : Event[K] extends (...args: never) => void
        ? never
        : K
  ]: Event[K];
};

/**
 * The Alchemy event class of one effect-domain event: the same tag and data.
 *
 * @category models
 * @since 0.1.0
 */
export interface EventClass<Event extends Aggregate.Tagged> extends SchemaWithoutNew {
  readonly Type: DataOf<Event>;
  readonly kind: "Event";
  readonly annotations: Annotations;
  readonly tag: Event["_tag"];
  new (...args: globalThis.Array<unknown>): DataOf<Event>;
}

/**
 * The event a converted aggregate records after each accepted command's own
 * events, carrying the state its handler decided.
 *
 * @category models
 * @since 0.1.0
 */
export type Recorded<Name extends string, State> = AlchemyEvent.EventClass<
  `${Name}Recorded`,
  { readonly state: Schema.Codec<State, unknown> }
>;

type CommandClasses<Command, Rejection extends Aggregate.Tagged> = Command extends Aggregate.Tagged
  ? CommandClass<Command, Rejection>
  : never;

type EventClasses<Event> = Event extends Aggregate.Tagged ? EventClass<Event> : never;

/**
 * The Alchemy definition of a converted aggregate. Its state is `none` until
 * the instance's first accepted command, as an effect-domain instance does not
 * exist until one creates it.
 *
 * @category models
 * @since 0.1.0
 */
export interface Definition<
  Name extends string,
  Id extends string,
  State,
  Event extends Aggregate.Tagged,
  Command extends Aggregate.Tagged,
  Rejection extends Aggregate.Tagged,
>
  extends AlchemyAggregateModule.AnyDefinition {
  readonly id: Schema.Codec<Id, string>;
  readonly state: Schema.Option<Schema.Codec<State, unknown>>;
  readonly initial: Option.Option<State>;
  readonly commands: ReadonlyArray<CommandClasses<Command, Rejection | KernelRejection>>;
  readonly events: ReadonlyArray<EventClasses<Event> | Recorded<Name, State>>;
}

/**
 * A converted aggregate: an Alchemy aggregate class, to list in a
 * `Domain.Model` and `yield*` for its client, with the aggregate it was made
 * from and its {@link Recorded} event.
 *
 * @category models
 * @since 0.1.0
 */
export interface AlchemyAggregate<
  Name extends string,
  Id extends string,
  State,
  Event extends Aggregate.Tagged,
  Command extends Aggregate.Tagged,
  Rejection extends Aggregate.Tagged,
> extends AlchemyAggregateModule.AggregateClass<
  Name,
  Definition<Name, Id, State, Event, Command, Rejection>
> {
  readonly source: Aggregate.Aggregate<Name, Id, State, Event, Command, Rejection>;
  readonly Recorded: Recorded<Name, State>;
}

/**
 * What {@link make} takes: the aggregate's own rejection classes, which an
 * Alchemy command must declare to return them.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<Rejects extends ReadonlyArray<AlchemyRejection.Any>> {
  readonly rejects: Rejects;
}

/**
 * A type error on `rejects` unless it lists a class for every rejection the
 * aggregate's handlers and constraints can fail with.
 *
 * @category type-level
 * @since 0.1.0
 */
export type CoversRejections<Rejection, Rejects extends ReadonlyArray<AlchemyRejection.Any>> = [
  Exclude<Rejection, KernelRejection>,
] extends [AlchemyAggregateModule.InstanceOf<Rejects[number]>]
  ? unknown
  : {
      readonly rejects: `missing a class for ${Extract<Exclude<Rejection, KernelRejection>, Aggregate.Tagged>["_tag"]}`;
    };

/**
 * Any effect-domain aggregate, plain or declared on a root type.
 *
 * @category models
 * @since 0.1.0
 */
export interface Any {
  readonly name: string;
  readonly id: Schema.Top;
  readonly handlers: ReadonlyArray<unknown>;
}

/** An aggregate with its type parameters erased, as {@link make} runs it. */
type Erased = Aggregate.Aggregate<
  string,
  string,
  unknown,
  Aggregate.Tagged,
  Aggregate.Tagged,
  Aggregate.Tagged
>;

/**
 * The converted aggregate {@link make} gives for `A`.
 *
 * @category type-level
 * @since 0.1.0
 */
export type AlchemyAggregateOf<A extends Any> =
  A extends Aggregate.Aggregate<
    infer Name,
    infer Id extends string,
    infer State,
    infer Event,
    infer _Command,
    infer _Rejection
  >
    ? AlchemyAggregate<
        Name,
        Id,
        State,
        Event,
        Extract<Aggregate.CommandOf<A>, Aggregate.Tagged>,
        Extract<Aggregate.RejectionOf<A>, Aggregate.Tagged>
      >
    : never;

/**
 * A type error on `rejects` unless the aggregate's id decodes to a string, as
 * an Alchemy aggregate's must.
 *
 * @category type-level
 * @since 0.1.0
 */
export type IdIsString<A extends Any> = A["id"]["Type"] extends string
  ? unknown
  : { readonly rejects: "an Alchemy aggregate's id must decode to a string" };

/** Whether `schema` carries its fields, as a message an Alchemy class is made from must. */
const isMessage = (schema: Schema.Top): schema is AlchemyMessage.Message =>
  Predicate.hasProperty(schema, "fields");

/** The message schemas of `schemas`, or the `DeclarationError` for one that is not one. */
const messages = (name: string, schemas: ReadonlyArray<Schema.Top>) =>
  Array.map(schemas, (schema) => {
    if (!isMessage(schema)) {
      throw new DeclarationError({
        type: name,
        message: `${name}'s ${schema.ast._tag} message has no fields; declare commands and events as Schema.TaggedClass or Schema.TaggedStruct`,
      });
    }
    return schema;
  });

/**
 * Convert `aggregate` to an Alchemy Domain aggregate of the same name and id.
 * Each command becomes an Alchemy command whose `decide` runs the aggregate's
 * own handler through `Aggregate.decide`, so the tenant and archive checks and
 * the commit stamps hold (`TENANT-001`, `ARCHIVE-001`, `STAMP-001`): the
 * commit's time is Alchemy's, and its actor and tenant come from
 * `Audit.CurrentActor` and `Tenancy.CurrentTenant` when the command's sender
 * provides them. An accepted command records its events then `Recorded`; an
 * `Unchanged` one records nothing, and a rejection records nothing.
 *
 * Each Alchemy command carries the instance's id in an `id` field beside the
 * command's own, which Alchemy reads to route it.
 *
 * Commands and events must be `Schema.TaggedClass`es or `Schema.TaggedStruct`s,
 * the id must decode to a string, and no command may declare its own `id` field; otherwise it throws `DeclarationError`.
 * `rejects` lists the aggregate's own rejection classes; the kernel's are
 * added to every command.
 *
 * @example
 * ```ts
 * import * as Domain from "@alchemy.run/domain"
 * import { Aggregate, Decision } from "@thomasfosterau/effect-domain"
 * import { AlchemyAggregate } from "@thomasfosterau/effect-domain-alchemy"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 * class Open extends Schema.TaggedClass<Open>()("Open", { owner: Schema.String }) {}
 *
 * const Account = Aggregate.make("Account", {
 *   id: Schema.String,
 *   state: Schema.Struct({ owner: Schema.String }),
 *   events: [Opened],
 * }).creates(Open, ({ owner }) => Effect.succeed(Decision.accept({ owner }, [new Opened({ owner })])))
 *
 * const AlchemyAccount = AlchemyAggregate.make(Account, { rejects: [] })
 *
 * class Bank extends Domain.Model("Bank", { aggregates: [AlchemyAccount] }) {}
 * strictEqual(Bank.aggregates[0].aggregateName, "Account")
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <A extends Any, const Rejects extends ReadonlyArray<AlchemyRejection.Any>>(
  aggregate: A,
  options: Options<Rejects> & CoversRejections<Aggregate.RejectionOf<A>, Rejects> & IdIsString<A>,
): AlchemyAggregateOf<A> => {
  // SAFETY: `A` is an `Aggregate`, whose parameters `make` erases: the conversion only reads its schemas and hands its own values back to it.
  const source = aggregate as unknown as Erased;
  const { name } = source;
  const commands = messages(name, source.commands);
  Option.map(
    Array.findFirst(commands, (schema) => Record.has(schema.fields, "id")),
    (schema) => {
      throw new DeclarationError({
        type: name,
        message: `${name}'s ${AlchemyMessage.tagOf(schema)} command declares an id field, which its Alchemy command uses for the instance's id`,
      });
    },
  );
  const events = messages(name, source.events);
  const Recorded = AlchemyEvent.make(`${name}Recorded`, { state: source.state });
  const alchemyEvents = [...Array.map(events, AlchemyMessage.event), Recorded];
  const rejects = Array.dedupe([...kernelRejections, ...options.rejects]);
  const toAlchemy = Record.fromEntries(
    Array.map(events, (schema) => [
      AlchemyMessage.event(schema).tag,
      AlchemyMessage.toAlchemy(schema),
    ]),
  );

  const decide =
    (schema: AlchemyMessage.Message) =>
    (
      state: Option.Option<unknown>,
      command: Aggregate.Tagged,
      context: AlchemyAggregateModule.DecideContext<string>,
    ) =>
      Effect.gen(function* () {
        const input = yield* AlchemyMessage.toDomain(schema)(command);
        const commit = yield* Aggregate.currentCommit;
        const decision = yield* Aggregate.decide(source, context.id, input, state, {
          ...commit,
          at: context.now,
        });
        if (Decision.isUnchanged(decision)) {
          return [];
        }
        const recorded = yield* Effect.forEach(
          decision.events,
          (event) =>
            Option.match(Record.get(toAlchemy, event._tag), {
              onNone: () => Effect.die(`${name} decided ${event._tag}, which it does not declare`),
              onSome: (convert) => convert(event),
            }),
          { concurrency: 1 },
        );

        return [...recorded, new Recorded({ state: decision.state })];
      });

  const alchemyCommands = Array.map(commands, (schema) =>
    AlchemyCommand.make(AlchemyMessage.tagOf(schema), {
      input: { ...AlchemyMessage.fieldsOf(schema), id: source.id },
      events: alchemyEvents,
      rejects,
    }),
  );

  // SAFETY: Alchemy types a definition from literal commands; these are built from runtime schemas, and `AlchemyAggregateOf` restates the result's types.
  const Base = AlchemyAggregateModule.make(name, {
    id: source.id,
    state: Schema.Option(source.state),
    initial: Option.none(),
    commands: alchemyCommands,
    keyOf: (command: { readonly id: string }) => command.id,
    decide: Record.fromEntries(
      Array.map(commands, (schema) => [AlchemyMessage.tagOf(schema), decide(schema)]),
    ),
    evolve: {
      ...Record.fromEntries(
        Array.map(
          events,
          (schema) =>
            [AlchemyMessage.tagOf(schema), (current: Option.Option<unknown>) => current] as const,
        ),
      ),
      [Recorded.tag]: (_: Option.Option<unknown>, event: { readonly state: unknown }) =>
        Option.some(event.state),
    },
  } as never);

  // SAFETY: the class is `Base` with `source` and `Recorded`, whose types `AlchemyAggregateOf` derives from `A`.
  return class extends Base {
    static readonly source = aggregate;
    static readonly Recorded = Recorded;
  } as unknown as AlchemyAggregateOf<A>;
};
