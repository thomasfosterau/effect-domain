/** Building an aggregate definition, and choosing the handler that decides a command. */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Decision from "../../Decision.ts";
import { AggregateAlreadyExists, AggregateNotFound, CommandNotApplicable } from "../../Errors.ts";
import type * as History from "../../History.ts";
import type * as Repository from "../../Repository.ts";
import * as Type from "../../Type.ts";
import type {
  Aggregate,
  ConstraintRejection,
  HandlerContext,
  MessageSchema,
  Tagged,
} from "../../Aggregate.ts";

/** What `execute` hands a handler: the id, and the names errors carry. */
export interface DispatchContext<Id> extends HandlerContext<Id> {
  readonly name: string;
  readonly encodedId: string;
}

/** One registered handler, with its command type erased. */
export interface Handler<Id, State, Event, Rejection> {
  /** Whether `command` is the one this handler was registered for. */
  readonly accepts: (command: Tagged) => boolean;
  /** The type it is declared on; `none` for a creating command or a plain aggregate's. */
  readonly on: Option.Option<Type.Any>;
  /** Whether a trait the type includes gives it, so that one the type declares itself wins. */
  readonly fromTrait: boolean;
  readonly decide: (
    command: Tagged,
    current: Option.Option<State>,
    context: DispatchContext<Id>,
  ) => Effect.Effect<
    Decision.Decision<State, Event>,
    Rejection | AggregateNotFound | AggregateAlreadyExists
  >;
  /** The failure when the command reaches an instance outside every handler's type. */
  readonly inapplicable: (
    command: Tagged,
    context: DispatchContext<Id> & { readonly type: string },
  ) => Effect.Effect<never, Rejection>;
}

/** `commands` with `command`, once however many types declare a handler for it. */
export const declaring = (
  commands: ReadonlyArray<Schema.Top>,
  command: Schema.Top,
): ReadonlyArray<Schema.Top> =>
  Array.contains(commands, command) ? commands : Array.append(commands, command);

export const unreachable = (command: Tagged, context: DispatchContext<unknown>) =>
  Effect.die(`${context.name} has no handler for ${command._tag}`);

export const notApplicable = (
  command: Tagged,
  context: DispatchContext<unknown> & { readonly type: string },
) =>
  Effect.fail(
    new CommandNotApplicable({
      aggregate: context.name,
      id: context.encodedId,
      command: command._tag,
      type: context.type,
    }),
  );

/** A handler for a creating command, which fails `AggregateAlreadyExists` on a taken id. */
export const creating = <Id, State, Event extends Tagged, C extends Tagged, R>(
  command: MessageSchema<C>,
  decide: (
    command: C,
    context: HandlerContext<Id>,
  ) => Effect.Effect<Decision.Accepted<State, Event>, R>,
): Handler<Id, State, Event, R> => {
  const is = Schema.is(command);
  return {
    accepts: is,
    on: Option.none(),
    fromTrait: false,
    decide: (input, current, context) =>
      !is(input)
        ? unreachable(input, context)
        : Option.isSome(current)
          ? Effect.fail(
              new AggregateAlreadyExists({ aggregate: context.name, id: context.encodedId }),
            )
          : decide(input, { id: context.id }),
    inapplicable: unreachable,
  };
};

/**
 * A handler for a command on an existing instance, which fails
 * `AggregateNotFound` when there is none. `applies` narrows the state to the
 * extent of the type it is declared on, if any.
 */
export const updating = <
  Id,
  State,
  Narrowed extends State,
  Event extends Tagged,
  C extends Tagged,
  R,
  F,
>(
  on: Option.Option<Type.Any>,
  command: MessageSchema<C>,
  applies: (state: State) => state is Narrowed,
  decide: (
    state: Narrowed,
    command: C,
    context: HandlerContext<Id>,
  ) => Effect.Effect<Decision.Decision<State, Event>, R>,
  inapplicable: (
    command: Tagged,
    context: DispatchContext<Id> & { readonly type: string },
  ) => Effect.Effect<never, F>,
): Handler<Id, State, Event, R | F> => {
  const is = Schema.is(command);
  return {
    accepts: is,
    on,
    fromTrait: false,
    decide: (input, current, context) =>
      Option.match(current, {
        onNone: () =>
          Effect.fail(new AggregateNotFound({ aggregate: context.name, id: context.encodedId })),
        onSome: (state) =>
          is(input) && applies(state)
            ? decide(state, input, { id: context.id })
            : unreachable(input, context),
      }),
    inapplicable,
  };
};

export const everything = <State>(_: State): _ is State => true;

export const build = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  definition: Pick<
    Aggregate<Name, Id, State, Event, Command, Rejection>,
    | "name"
    | "id"
    | "state"
    | "stored"
    | "events"
    | "Repository"
    | "History"
    | "instanceType"
    | "concerns"
  >,
  commands: ReadonlyArray<Schema.Top>,
  handlers: ReadonlyArray<Handler<Id, State, Event, Rejection>>,
  constraints: Record.ReadonlyRecord<string, ConstraintRejection<Id, State, Rejection>>,
): Aggregate<Name, Id, State, Event, Command, Rejection> => ({
  ...definition,
  commands,
  handlers,
  constraints,
  creates: (command, decide) =>
    build<
      Name,
      Id,
      State,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(
      definition,
      declaring(commands, command),
      [...handlers, creating(command, decide)],
      constraints,
    ),
  handles: (command, decide) =>
    build<
      Name,
      Id,
      State,
      Event,
      Command | (typeof command)["Type"],
      Rejection | Effect.Error<ReturnType<typeof decide>>
    >(
      definition,
      declaring(commands, command),
      [...handlers, updating(Option.none(), command, everything, decide, unreachable)],
      constraints,
    ),
  onConstraint: <Rejects>(constraint: string, reject: ConstraintRejection<Id, State, Rejects>) =>
    build<Name, Id, State, Event, Command, Rejection | Rejects>(definition, commands, handlers, {
      ...constraints,
      [constraint]: reject,
    }),
});

export const repositoryKey = <Name extends string, Id, State>(name: Name) =>
  Context.Service<Repository.For<Name>, Repository.Repository<Id, State>>(
    `effect-domain/Repository/${name}`,
  );

export const historyKey = <Name extends string, Id, State>(name: Name) =>
  Context.Service<History.For<Name>, History.History<Id, State>>(`effect-domain/History/${name}`);

/** `type` and its supertypes, nearest first: a breadth-first walk in declaration order. */
const lineage = (
  frontier: ReadonlyArray<Type.Any>,
  seen: ReadonlyArray<string> = [],
): ReadonlyArray<string> => {
  const fresh = Array.dedupe(
    Array.filter(
      Array.map(frontier, (type) => type.name),
      (name) => !Array.contains(seen, name),
    ),
  );
  return Array.isReadonlyArrayNonEmpty(fresh)
    ? lineage(
        Array.flatMap(frontier, (type) => type.supertypes),
        [...seen, ...fresh],
      )
    : seen;
};

/**
 * The handler that decides `command`. Without a stored instance (or on a
 * plain aggregate) it is the first registered for the command. Otherwise it
 * is the one declared on the type nearest the instance type: no other
 * applicable handler's type is a subtype of its type, and among unrelated
 * ones the nearer in the instance type's lineage wins, then one the type
 * declares itself over one a trait gives it, then the earlier registered.
 */
export const dispatch = <Id, State, Event extends Tagged, Rejection>(
  aggregate: Pick<
    Aggregate<string, Id, State, Event, Tagged, Rejection>,
    "handlers" | "instanceType"
  >,
  command: Tagged,
  current: Option.Option<State>,
  context: DispatchContext<Id>,
): Effect.Effect<
  Decision.Decision<State, Event>,
  Rejection | AggregateNotFound | AggregateAlreadyExists
> => {
  const accepting = Array.filter(aggregate.handlers, (handler) => handler.accepts(command));
  const typed = Option.flatMap(current, (state) =>
    Option.map(aggregate.instanceType, (typeOf) => typeOf(state)),
  );
  const chosen = Option.match(typed, {
    onNone: () => Array.head(accepting),
    onSome: (type) => {
      const applicable = Array.filter(accepting, (handler) =>
        Option.match(handler.on, {
          onNone: () => true,
          onSome: (on) => Type.isSubtypeOf(type, on),
        }),
      );
      const declared = Array.getSomes(
        Array.map(applicable, (handler) => Option.map(handler.on, (on) => ({ handler, on }))),
      );
      const nearest = Array.filter(
        declared,
        ({ on }) =>
          !Array.some(declared, (other) => other.on !== on && Type.isSubtypeOf(other.on, on)),
      );
      const order = lineage([type]);
      return Option.orElse(
        Option.map(
          Array.head(
            Array.sortWith(
              nearest,
              ({ on, handler }) => order.indexOf(on.name) * 2 + (handler.fromTrait ? 1 : 0),
              Number.Order,
            ),
          ),
          ({ handler }) => handler,
        ),
        () => Array.head(applicable),
      );
    },
  });
  return Option.match(chosen, {
    onSome: (handler) => handler.decide(command, current, context),
    onNone: () =>
      Option.match(Array.head(accepting), {
        // Unreachable through the types: every `Command` has a handler.
        onNone: () => unreachable(command, context),
        onSome: (handler) =>
          handler.inapplicable(command, {
            ...context,
            type: Option.match(typed, { onNone: () => "", onSome: (type) => type.name }),
          }),
      }),
  });
};
