/**
 * The kernel's `Outbox` as a durable work queue: each accepted command's entry
 * is offered to a `PersistedQueue` (`effect/persistence`) in the command's
 * transaction, and workers `take` it, at least once, with retries.
 *
 * @since 0.1.0
 */
import { TransientFailure } from "@thomasfosterau/effect-domain/Errors";
import { type Entry as EntryPort, Outbox } from "@thomasfosterau/effect-domain/Outbox";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as PersistedQueue from "effect/persistence/PersistedQueue";
import { PersistedQueueError, PersistedQueueFactory } from "effect/persistence/PersistedQueue";
import type * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
import { fromSqlError, openClient } from "./Transaction.ts";

/**
 * An outbox entry as the queue carries it: one accepted command's encoded
 * events. Consumers dedupe on `(aggregate, id, version)`.
 *
 * @category schemas
 * @since 0.1.0
 */
export const Entry = Schema.Struct({
  aggregate: Schema.String,
  id: Schema.String,
  version: Schema.BigInt,
  events: Schema.Array(Schema.Struct({ _tag: Schema.String, payload: Schema.Unknown })),
});

/**
 * @category schemas
 * @since 0.1.0
 */
export type Entry = typeof Entry.Type;

/**
 * The queue the entries go to, and how its workers retry.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options {
  /** The queue's name. Default `effect-domain-outbox`. */
  readonly name?: string;
  /** How many times a worker's failure is retried before the entry is dead-lettered. */
  readonly maxAttempts?: number;
  /** The delay between a worker's attempts. */
  readonly retrySchedule?: Schedule.Schedule<unknown, number>;
}

/**
 * The outbox's queue, for a worker to `take` entries from, or for the
 * {@link layer} to offer them to.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as PersistedQueue from "effect/persistence/PersistedQueue";
 * import { QueueOutbox } from "@thomasfosterau/effect-domain-sql";
 *
 * // A worker publishing each entry; a failure is retried, so publish idempotently.
 * const worker = Effect.gen(function* () {
 *   const queue = yield* QueueOutbox.queue();
 *   yield* Effect.forever(
 *     queue.take((entry) => Effect.log(`${entry.aggregate} ${entry.id} v${entry.version}`)),
 *   );
 * });
 *
 * const program = Effect.gen(function* () {
 *   const queue = yield* QueueOutbox.queue();
 *   yield* queue.offer({ aggregate: "List", id: "l-1", version: 0n, events: [] });
 *   yield* queue.take((entry) => Effect.succeed(entry.version));
 * }).pipe(
 *   Effect.provide(PersistedQueue.layer.pipe(Layer.provide(PersistedQueue.layerStoreMemory))),
 * );
 *
 * Effect.runPromise(program);
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const queue = (
  options: Options = {},
): Effect.Effect<PersistedQueue.PersistedQueue<Entry>, never, PersistedQueueFactory> =>
  PersistedQueueFactory.use((factory) =>
    factory.make({
      name: options.name ?? "effect-domain-outbox",
      schema: Entry,
      maxAttempts: options.maxAttempts,
      retrySchedule: options.retrySchedule,
    }),
  );

/** An offer's failure: the SQL store's driver failure through `fromSqlError`, anything else a defect. */
const fromOfferError = (
  error: PersistedQueue.PersistedQueueError | Schema.SchemaError,
): Effect.Effect<never, TransientFailure> =>
  Schema.is(PersistedQueueError)(error) && isSqlError(error.cause)
    ? fromSqlError(error.cause)
    : Effect.die(error);

/**
 * `Outbox` on the queue {@link queue} names: `record` offers the entry on the
 * open `SqlClient` transaction. With `PersistedQueue.layerStoreSql` on the
 * same client, the offer is a row the transaction writes, so it is enqueued
 * only if the command commits (`AGG-002`), and exactly once per commit; a
 * worker sees it at least once. `record` requires `InTransaction` and dies
 * outside a `SqlClient` transaction (`TX-002`).
 *
 * A store on another backend (memory, Redis) offers at once, outside the
 * transaction: use it only where losing that guarantee is acceptable.
 *
 * @category layers
 * @since 0.1.0
 */
export const layer = (
  options: Options = {},
): Layer.Layer<Outbox, never, PersistedQueueFactory | SqlClient.SqlClient> =>
  Layer.effect(
    Outbox,
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient;
      const entries = yield* queue(options);
      return Outbox.of({
        record: Effect.fn("QueueOutbox.record")(function* (entry: EntryPort) {
          yield* openClient(client, "QueueOutbox");
          yield* entries.offer(entry).pipe(Effect.catch(fromOfferError));
        }),
      });
    }),
  );
