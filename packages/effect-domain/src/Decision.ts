/**
 * What a command handler returns: the instance's next state with the events
 * that explain it, or no change at all.
 *
 * @since 0.1.0
 */
import * as Predicate from "effect/Predicate";

/**
 * The command is accepted: `state` replaces the instance's state and `events`
 * go to the outbox in the same transaction.
 *
 * @category models
 * @since 0.1.0
 */
export interface Accepted<out State, out Event> {
  readonly _tag: "Accepted";
  readonly state: State;
  readonly events: ReadonlyArray<Event>;
}

/**
 * The command is accepted but changes nothing: no version is written and no
 * event is recorded. Only an update handler may return it.
 *
 * @category models
 * @since 0.1.0
 */
export interface Unchanged {
  readonly _tag: "Unchanged";
}

/**
 * An update handler's result.
 *
 * @category models
 * @since 0.1.0
 */
export type Decision<State, Event> = Accepted<State, Event> | Unchanged;

/**
 * Accept a command with the next state and the events it produced.
 *
 * @example
 * ```ts
 * import { Decision } from "@thomasfosterau/effect-domain"
 * import { strictEqual } from "node:assert"
 *
 * const decision = Decision.accept({ count: 1 }, [{ _tag: "Incremented" as const }])
 * strictEqual(decision.state.count, 1)
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const accept = <State, Event = never>(
  state: State,
  events: ReadonlyArray<Event> = [],
): Accepted<State, Event> => ({ _tag: "Accepted", state, events });

/**
 * Accept a command that changes nothing, such as adding a member who is
 * already one, when the domain treats a repeat as success rather than a
 * rejection.
 *
 * @category constructors
 * @since 0.1.0
 */
export const unchanged: Unchanged = { _tag: "Unchanged" };

/**
 * Whether `decision` is {@link unchanged}.
 *
 * @category guards
 * @since 0.1.0
 */
export const isUnchanged = <State, Event>(
  decision: Decision<State, Event>,
): decision is Unchanged => Predicate.isTagged(decision, "Unchanged");
