/**
 * An aggregate: one consistency unit of the domain, with an id, a state and
 * the commands that change it. Handlers are pure Effects with no
 * requirements, so the same `decide` runs offline against a client replica
 * and again on the server against the database.
 *
 * @since 0.1.0
 */
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Decision from "./Decision.ts";
import {
  AggregateAlreadyExists,
  AggregateNotFound,
  type ConstraintViolated,
  type TransientFailure,
  type VersionConflict,
} from "./Errors.ts";
import { Outbox, type Event as OutboxEvent } from "./Outbox.ts";
import type * as Repository from "./Repository.ts";
import type { InTransaction } from "./Transaction.ts";

/**
 * Every command and event is a tagged value, typically a `Schema.TaggedClass`
 * instance.
 *
 * @category models
 * @since 0.1.0
 */
export interface Tagged {
  readonly _tag: string;
}

/**
 * A schema for a tagged message (a command or an event), typically a
 * `Schema.TaggedClass`.
 *
 * @category models
 * @since 0.1.0
 */
export type MessageSchema<T extends Tagged> = Schema.Codec<T, unknown>;

/**
 * What every handler receives beside the command.
 *
 * @category models
 * @since 0.1.0
 */
export interface HandlerContext<out Id> {
  readonly id: Id;
}

/**
 * What a constraint rejection receives beside the violation: the instance and
 * the state whose save broke the constraint.
 *
 * @category models
 * @since 0.1.0
 */
export interface ConstraintContext<out Id, out State> {
  readonly id: Id;
  readonly state: State;
}

/**
 * Builds an aggregate's own rejection from a constraint violation.
 *
 * @category models
 * @since 0.1.0
 */
export type ConstraintRejection<in Id, in State, out Rejection> = (
  violation: ConstraintViolated,
  context: ConstraintContext<Id, State>,
) => Rejection;

/** An `Unchanged` decision, carrying the instance it left as it was. */
interface Kept<State> {
  readonly _tag: "Kept";
  readonly loaded: Repository.Loaded<State>;
}

/**
 * One registered handler, with its command type erased. It answers `none`
 * when the command is not its own.
 */
type Handler<Id, State, Event, Rejection> = (
  command: Tagged,
  current: Option.Option<Repository.Loaded<State>>,
  context: HandlerContext<Id> & { readonly name: string; readonly encodedId: string },
) => Option.Option<
  Effect.Effect<
    Decision.Accepted<State, Event> | Kept<State>,
    Rejection | AggregateNotFound | AggregateAlreadyExists
  >
>;

/**
 * An aggregate definition. Build one with {@link make}, then register each
 * command with {@link Aggregate.creates} or {@link Aggregate.handles}; each
 * call returns a new definition with the command and its rejections added to
 * the types.
 *
 * @category models
 * @since 0.1.0
 */
export interface Aggregate<
  in out Name extends string,
  in out Id,
  in out State,
  in out Event extends Tagged,
  out Command extends Tagged,
  out Rejection,
> {
  readonly name: Name;
  readonly id: Schema.Codec<Id, string>;
  readonly state: Schema.Codec<State, unknown>;
  readonly events: ReadonlyArray<MessageSchema<Event>>;
  readonly commands: ReadonlyArray<Schema.Top>;
  /**
   * The context key of this aggregate's repository. Provide it with
   * `Layer.succeed(Aggregate.Repository, repository)` or an adapter's builder.
   */
  readonly Repository: Context.Service<Repository.For<Name>, Repository.Repository<Id, State>>;
  /** The registered handlers, tried in order. */
  readonly handlers: ReadonlyArray<Handler<Id, State, Event, Rejection>>;
  /** The declared constraint rejections, by constraint name. */
  readonly constraints: R.ReadonlyRecord<string, ConstraintRejection<Id, State, Rejection>>;

  /**
   * Register a command that creates an instance. It fails
   * `AggregateAlreadyExists` when the id is taken.
   */
  creates<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      command: C,
      context: HandlerContext<Id>,
    ) => Effect.Effect<Decision.Accepted<State, Event>, R>,
  ): Aggregate<Name, Id, State, Event, Command | C, Rejection | R>;

  /**
   * Register a command on an existing instance. It fails `AggregateNotFound`
   * when there is none.
   */
  handles<C extends Tagged, R = never>(
    command: MessageSchema<C>,
    decide: (
      state: State,
      command: C,
      context: HandlerContext<Id>,
    ) => Effect.Effect<Decision.Decision<State, Event>, R>,
  ): Aggregate<Name, Id, State, Event, Command | C, Rejection | R>;

  /**
   * Declare the rejection for a database constraint, named as the backend
   * reports it. When a save fails `ConstraintViolated` for `constraint`,
   * `execute` fails with what `reject` builds instead; a violation of an
   * undeclared constraint is a defect. A later declaration for the same
   * constraint replaces an earlier one.
   */
  onConstraint<R>(
    constraint: string,
    reject: ConstraintRejection<Id, State, R>,
  ): Aggregate<Name, Id, State, Event, Command, Rejection | R>;
}

/**
 * The command type an aggregate accepts.
 *
 * @category type-level
 * @since 0.1.0
 */
export type CommandOf<A> =
  A extends Aggregate<infer _N, infer _I, infer _S, infer _E, infer C, infer _R> ? C : never;

/**
 * The rejections an aggregate's handlers and constraint declarations can fail
 * with.
 *
 * @category type-level
 * @since 0.1.0
 */
export type RejectionOf<A> =
  A extends Aggregate<infer _N, infer _I, infer _S, infer _E, infer _C, infer R> ? R : never;

const build = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  definition: Pick<
    Aggregate<Name, Id, State, Event, Command, Rejection>,
    "name" | "id" | "state" | "events" | "Repository"
  >,
  commands: ReadonlyArray<Schema.Top>,
  handlers: ReadonlyArray<Handler<Id, State, Event, Rejection>>,
  constraints: R.ReadonlyRecord<string, ConstraintRejection<Id, State, Rejection>>,
): Aggregate<Name, Id, State, Event, Command, Rejection> => ({
  ...definition,
  commands,
  handlers,
  constraints,
  creates: (command, decide) => {
    const is = Schema.is(command);
    const handler: Handler<
      Id,
      State,
      Event,
      Rejection | Effect.Error<ReturnType<typeof decide>>
    > = (input, current, { name, encodedId, id }) =>
      is(input)
        ? Option.some(
            Option.isSome(current)
              ? Effect.fail(new AggregateAlreadyExists({ aggregate: name, id: encodedId }))
              : decide(input, { id }),
          )
        : Option.none();
    return build(definition, [...commands, command], [...handlers, handler], constraints);
  },
  handles: (command, decide) => {
    const is = Schema.is(command);
    const handler: Handler<
      Id,
      State,
      Event,
      Rejection | Effect.Error<ReturnType<typeof decide>>
    > = (input, current, { name, encodedId, id }) =>
      is(input)
        ? Option.some(
            Option.match(current, {
              onNone: () => Effect.fail(new AggregateNotFound({ aggregate: name, id: encodedId })),
              onSome: (loaded) =>
                Effect.map(
                  decide(loaded.state, input, { id }),
                  (decision): Decision.Accepted<State, Event> | Kept<State> =>
                    Decision.isUnchanged(decision) ? { _tag: "Kept", loaded } : decision,
                ),
            }),
          )
        : Option.none();
    return build(definition, [...commands, command], [...handlers, handler], constraints);
  },
  onConstraint: <Rejects>(constraint: string, reject: ConstraintRejection<Id, State, Rejects>) =>
    build<Name, Id, State, Event, Command, Rejection | Rejects>(definition, commands, handlers, {
      ...constraints,
      [constraint]: reject,
    }),
});

/**
 * Define an aggregate. `id` encodes to the string that names an instance in
 * errors and outbox streams; `state` is what the repository stores; `events`
 * lists every event any handler may emit, so the kernel can encode them for
 * the outbox.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision } from "@thomasfosterau/effect-domain"
 * import * as Effect from "effect/Effect"
 * import * as Schema from "effect/Schema"
 *
 * class Opened extends Schema.TaggedClass<Opened>()("Opened", { owner: Schema.String }) {}
 * class Open extends Schema.TaggedClass<Open>()("Open", { owner: Schema.String }) {}
 *
 * export const Account = Aggregate.make("Account", {
 *   id: Schema.String,
 *   state: Schema.Struct({ owner: Schema.String, balance: Schema.Number }),
 *   events: [Opened],
 * }).creates(Open, ({ owner }) =>
 *   Effect.succeed(Decision.accept({ owner, balance: 0 }, [new Opened({ owner })])),
 * )
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <
  const Name extends string,
  Id,
  State,
  const Events extends ReadonlyArray<MessageSchema<Tagged>>,
>(
  name: Name,
  options: {
    readonly id: Schema.Codec<Id, string>;
    readonly state: Schema.Codec<State, unknown>;
    readonly events: Events;
  },
): Aggregate<Name, Id, State, Events[number]["Type"], never, never> =>
  build<Name, Id, State, Events[number]["Type"], never, never>(
    {
      name,
      id: options.id,
      state: options.state,
      events: options.events,
      Repository: Context.Service<Repository.For<Name>, Repository.Repository<Id, State>>(
        `effect-domain/Repository/${name}`,
      ),
    },
    [],
    [],
    {},
  );

/**
 * The outcome of an executed command.
 *
 * @category models
 * @since 0.1.0
 */
export interface Executed<out Id, out State, out Event> {
  readonly id: Id;
  readonly state: State;
  readonly version: Repository.Version;
  /** The events recorded; empty when the decision was `Unchanged`. */
  readonly events: ReadonlyArray<Event>;
}

/**
 * Run one command against one instance, inside the caller's transaction:
 * load the instance, decide, save at the expected version, and record the
 * events in the outbox (`AGG-001`, `AGG-002`). A rejection, a `VersionConflict` or a backend failure
 * fails the effect, and the enclosing `Transaction.atomically` rolls back
 * everything in it. A save that breaks a constraint fails with the rejection
 * declared for it by {@link Aggregate.onConstraint} (`AGG-003`), and dies
 * when none is.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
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
 * const program = Transaction.atomically(Aggregate.execute(Account, "a-1", new Open({ owner: "ada" })))
 *
 * const executed = Effect.runSync(
 *   program.pipe(Effect.provide(Testing.repository(Account).pipe(Layer.provideMerge(Testing.layer)))),
 * )
 * strictEqual(executed.version, 0n)
 * ```
 *
 * @category execution
 * @since 0.1.0
 */
export const execute = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
): Effect.Effect<
  Executed<Id, State, Event>,
  Rejection | AggregateNotFound | AggregateAlreadyExists | VersionConflict | TransientFailure,
  Repository.For<Name> | Outbox | InTransaction
> =>
  Effect.gen(function* () {
    const repository = yield* aggregate.Repository;
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    const current = yield* repository.load(id);
    const context = { id, name: aggregate.name, encodedId };
    const decision = yield* Option.match(
      Arr.findFirst(aggregate.handlers, (handler) => handler(command, current, context)),
      {
        // Unreachable through the types: every `Command` has a handler.
        onNone: () => Effect.die(`${aggregate.name} has no handler for ${command._tag}`),
        onSome: (decide) => decide,
      },
    );
    if (P.isTagged(decision, "Kept")) {
      const { state, version } = decision.loaded;
      return { id, state, version, events: [] };
    }
    const version = yield* repository
      .save({
        id,
        expected: Option.map(current, (loaded) => loaded.version),
        state: decision.state,
      })
      .pipe(
        Effect.catchTag("ConstraintViolated", (violation) =>
          Option.match(R.get(aggregate.constraints, violation.constraint), {
            onNone: () => Effect.die(violation),
            onSome: (reject) => Effect.fail(reject(violation, { id, state: decision.state })),
          }),
        ),
      );
    if (Arr.isReadonlyArrayNonEmpty(decision.events)) {
      const outbox = yield* Outbox;
      const events = yield* encodeEvents(aggregate.events, decision.events);
      yield* outbox.record({ aggregate: aggregate.name, id: encodedId, version, events });
    }
    return { id, state: decision.state, version, events: decision.events };
  });

const encodeEvents = <Event extends Tagged>(
  schemas: ReadonlyArray<MessageSchema<Event>>,
  events: ReadonlyArray<Event>,
): Effect.Effect<ReadonlyArray<OutboxEvent>> => {
  const encode = Schema.encodeEffect(Schema.Union(schemas));
  return Effect.forEach(
    events,
    (event) =>
      encode(event).pipe(
        Effect.map((payload) => ({ _tag: event._tag, payload })),
        Effect.orDie,
      ),
    { concurrency: 1 },
  );
};
