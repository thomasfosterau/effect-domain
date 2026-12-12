/**
 * The transactional outbox port: the events an accepted command produced,
 * recorded in the same transaction as its state. Events are a by-product of
 * the write, never the record; the database stays the source of truth.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { TransientFailure } from "./Errors.ts";
import type { Version } from "./Repository.ts";
import type { InTransaction } from "./Transaction.ts";

/**
 * One encoded event. `payload` is the event's JSON encoding under its
 * aggregate's event schema (`Schema.toCodecJson`), so it is always a JSON
 * value an adapter can store as JSON: a `bigint` field is a string, a `Date`
 * an ISO string.
 *
 * @category models
 * @since 0.1.0
 */
export interface Event {
  readonly _tag: string;
  readonly payload: unknown;
}

/**
 * The events of one accepted command. A drain publishes entries in `version`
 * order per stream (`aggregate` + `id`); consumers dedupe on
 * `(aggregate, id, version, index)`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Entry {
  readonly aggregate: string;
  /** The instance id, encoded by the aggregate's id schema. */
  readonly id: string;
  /** The version the command wrote. */
  readonly version: Version;
  readonly events: ReadonlyArray<Event>;
}

/**
 * The port an adapter fills (effect-drizzle-ext-pg's outbox table, say).
 * `record` runs inside the caller's transaction, so a rollback drops the
 * entry with the state it explains.
 *
 * @category services
 * @since 0.1.0
 */
export class Outbox extends Context.Service<
  Outbox,
  {
    readonly record: (entry: Entry) => Effect.Effect<void, TransientFailure, InTransaction>;
  }
>()("effect-domain/Outbox") {}
