/**
 * Reactions: "when this event is recorded, run that command", declared in
 * domain terms and run inside the open transaction, so a whole saga commits
 * or rolls back as one. Experimental: the API may change in any release.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type Aggregate,
  type Executed,
  type MessageSchema,
  type Tagged,
  execute,
} from "./Aggregate.ts";
import type { Outbox } from "./Outbox.ts";
import type * as Repository from "./Repository.ts";
import type { InTransaction } from "./Transaction.ts";

/**
 * One executed command of a run: the aggregate it ran on and its outcome.
 *
 * @category models
 * @since 0.1.0
 */
export interface Step {
  readonly aggregate: string;
  readonly executed: Executed<unknown, unknown, Tagged>;
  /** How many reactions deep it ran: `0` for the command that started the run. */
  readonly depth: number;
}

/**
 * A command to run on one instance, built by {@link dispatch}, failing `E`
 * and requiring `R` when it runs.
 *
 * @category models
 * @since 0.1.0
 */
export interface Dispatch<out E, out R> {
  readonly aggregate: string;
  readonly run: Effect.Effect<Executed<unknown, unknown, Tagged>, E, R>;
}

/**
 * The command `command` on the instance `id` of `aggregate`, to start a
 * {@link run} or for a reaction to return. Running it is
 * `Aggregate.execute`, inside the caller's transaction.
 *
 * @category constructors
 * @since 0.1.0
 */
export const dispatch = <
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
): Dispatch<
  Effect.Error<ReturnType<typeof execute<Name, Id, State, Event, Command, Rejection>>>,
  Repository.For<Name> | Outbox | InTransaction
> => ({ aggregate: aggregate.name, run: execute(aggregate, id, command) });

/**
 * What a reaction is told about the command whose event it reacts to.
 *
 * @category models
 * @since 0.1.0
 */
export interface Source<out Id, out State> {
  readonly id: Id;
  /** The state the command saved. */
  readonly state: State;
  readonly version: Repository.Version;
}

/**
 * A declared reaction, from {@link on}: the commands to run when an event of
 * one aggregate is recorded. Its dispatches fail `E` and require `R`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Reaction<out E, out R> {
  readonly aggregate: string;
  /** The dispatches for `event`, or none when it is not this reaction's event or source. */
  readonly react: (
    event: Tagged,
    executed: Executed<unknown, unknown, Tagged>,
  ) => ReadonlyArray<Dispatch<E, R>>;
}

/**
 * The reactions a {@link run} follows, built by {@link on} and its `.on`.
 * Their dispatches fail `E` and require `R`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Policy<out E, out R> {
  readonly reactions: ReadonlyArray<Reaction<E, R>>;
  /** Add a reaction: see {@link on}. */
  on<
    Name extends string,
    Id,
    State,
    Event extends Tagged,
    Command extends Tagged,
    Rejection,
    Ev extends Event,
    DE,
    DR,
  >(
    aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
    event: MessageSchema<Ev>,
    react: (
      event: Ev,
      source: Source<Id, State>,
    ) => Dispatch<DE, DR> | ReadonlyArray<Dispatch<DE, DR>>,
  ): Policy<E | DE, R | DR>;
}

const policy = <E, R>(reactions: ReadonlyArray<Reaction<E, R>>): Policy<E, R> => ({
  reactions,
  on<
    Name extends string,
    Id,
    State,
    Event extends Tagged,
    Command extends Tagged,
    Rejection,
    Ev extends Event,
    DE,
    DR,
  >(
    aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
    event: MessageSchema<Ev>,
    react: (
      event: Ev,
      source: Source<Id, State>,
    ) => Dispatch<DE, DR> | ReadonlyArray<Dispatch<DE, DR>>,
  ): Policy<E | DE, R | DR> {
    const all: ReadonlyArray<Reaction<E | DE, R | DR>> = [
      ...reactions,
      reaction(aggregate, event, react),
    ];
    return policy(all);
  },
});

const reaction = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
  Ev extends Event,
  DE,
  DR,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  event: MessageSchema<Ev>,
  react: (
    event: Ev,
    source: Source<Id, State>,
  ) => Dispatch<DE, DR> | ReadonlyArray<Dispatch<DE, DR>>,
): Reaction<DE, DR> => {
  const isEvent = Schema.is(event);
  const isId = Schema.is(aggregate.id);
  const isState = Schema.is(aggregate.state);
  return {
    aggregate: aggregate.name,
    react: (recorded, { id, state, version }) =>
      // A run routes by aggregate name; the guards make the match exact.
      isEvent(recorded) && isId(id) && isState(state)
        ? Array.ensure(react(recorded, { id, state, version }))
        : [],
  };
};

/**
 * Declare a reaction to each `event` of `aggregate` a command records:
 * `react` decides, from the event and the command's outcome, which commands
 * to run next (none, one or several). Like a handler it needs no service, so
 * it decides the same offline and on the server. Chain `.on` to add more
 * reactions to the same {@link Policy}; each one's rejections join the run's
 * error channel.
 *
 * @category constructors
 * @since 0.1.0
 */
export const on: Policy<never, never>["on"] = (aggregate, event, react) =>
  policy([reaction(aggregate, event, react)]);

/**
 * A run went deeper than its `maxDepth`: the reactions most likely form a
 * cycle. Nothing it wrote commits once the enclosing transaction fails.
 *
 * @category errors
 * @since 0.1.0
 */
export class ReactionDepthExceeded extends Schema.TaggedError<
  ReactionDepthExceeded,
  { readonly brand: unique symbol }
>()("ReactionDepthExceeded", {
  maxDepth: Schema.Int,
  aggregate: Schema.String,
}) {}

/**
 * How a {@link run} cascades.
 *
 * @category models
 * @since 0.1.0
 */
export interface RunOptions {
  /** The deepest a reaction to a reaction may run. Default 16. */
  readonly maxDepth?: number;
}

/**
 * Run `start`, then every reaction to each event it records, and to theirs in
 * turn, depth first in the order the events were recorded, as a hand-written
 * saga would. Everything runs in the caller's transaction, so wrap the run
 * in `Transaction.atomically`: the first rejection fails the run and rolls
 * back every step (`TX-001`), and each step records its own events in the
 * outbox (`AGG-002`). A cascade deeper than `maxDepth` fails
 * `ReactionDepthExceeded`.
 *
 * On a staged-batch backend a load sees committed state, so a run must not
 * reach one instance twice.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Reaction, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * class Placed extends Schema.TaggedClass<Placed>()("Placed", { sku: Schema.String }) {}
 * class Place extends Schema.TaggedClass<Place>()("Place", { sku: Schema.String }) {}
 * class Reserved extends Schema.TaggedClass<Reserved>()("Reserved", { order: Schema.String }) {}
 * class Reserve extends Schema.TaggedClass<Reserve>()("Reserve", { order: Schema.String }) {}
 *
 * const Orders = Aggregate.make("Order", {
 *   id: Schema.String,
 *   state: Schema.Struct({ sku: Schema.String }),
 *   events: [Placed],
 * }).creates(Place, ({ sku }) => Effect.succeed(Decision.accept({ sku }, [new Placed({ sku })])))
 *
 * const Stock = Aggregate.make("Stock", {
 *   id: Schema.String,
 *   state: Schema.Struct({ reserved: Schema.Array(Schema.String) }),
 *   events: [Reserved],
 * }).handles(Reserve, ({ reserved }, { order }) =>
 *   Effect.succeed(Decision.accept({ reserved: [...reserved, order] }, [new Reserved({ order })])),
 * )
 *
 * // When an order is placed, reserve its stock.
 * const reserveStock = Reaction.on(Orders, Placed, ({ sku }, { id }) =>
 *   Reaction.dispatch(Stock, sku, new Reserve({ order: id })),
 * )
 *
 * const program = Transaction.atomically(
 *   Reaction.run(reserveStock, Reaction.dispatch(Orders, "o-1", new Place({ sku: "apple" }))),
 * )
 *
 * const steps = Effect.runSync(
 *   program.pipe(
 *     Effect.provide(
 *       Layer.mergeAll(
 *         Testing.repository(Orders),
 *         Testing.repository(Stock, { given: [["apple", { reserved: [] }]] }),
 *       ).pipe(Layer.provideMerge(Testing.layer)),
 *     ),
 *   ),
 * )
 * deepStrictEqual(
 *   steps.map(({ aggregate }) => aggregate),
 *   ["Order", "Stock"],
 * )
 * ```
 *
 * @category execution
 * @since 0.1.0
 */
export const run = <PE, PR, E, R>(
  reactions: Policy<PE, PR>,
  start: Dispatch<E, R>,
  options: RunOptions = {},
): Effect.Effect<ReadonlyArray<Step>, E | PE | ReactionDepthExceeded, R | PR> => {
  const maxDepth = options.maxDepth ?? 16;
  const step = (
    next: Dispatch<E | PE, R | PR>,
    depth: number,
  ): Effect.Effect<ReadonlyArray<Step>, E | PE | ReactionDepthExceeded, R | PR> =>
    depth > maxDepth
      ? Effect.fail(new ReactionDepthExceeded({ maxDepth, aggregate: next.aggregate }))
      : Effect.flatMap(next.run, (executed) => {
          const candidates = reactions.reactions.filter(
            (candidate) => candidate.aggregate === next.aggregate,
          );
          const following = executed.events.flatMap((event) =>
            candidates.flatMap((candidate) => candidate.react(event, executed)),
          );
          return Effect.map(
            Effect.forEach(following, (dispatched) => step(dispatched, depth + 1), {
              concurrency: 1,
            }),
            (nested) => [{ aggregate: next.aggregate, executed, depth }, ...Array.flatten(nested)],
          );
        });
  return step(start, 0);
};
