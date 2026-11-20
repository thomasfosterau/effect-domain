/**
 * The kernel's `Outbox` port over effect-drizzle-ext-pg's outbox table: each
 * accepted command's events are appended in the transaction that saved it.
 *
 * @since 0.1.0
 */
import type { Entry } from "@thomasfosterau/effect-domain/Outbox";
import { Outbox } from "@thomasfosterau/effect-domain/Outbox";
import * as Arr from "effect/Array";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { currentTransaction, fromDriverError } from "./Transaction.ts";

/**
 * One row to append, in the shape effect-drizzle-ext-pg's `makeOutbox` takes.
 *
 * @category models
 * @since 0.1.0
 */
export interface Row {
  readonly stream: string;
  readonly streamVersion: bigint;
  readonly eventIndex: number;
  readonly type: string;
  readonly payload: unknown;
}

/**
 * The part of an outbox this module uses: `makeOutbox({ table,
 * CurrentTransaction })` from `@thomasfosterau/effect-drizzle-ext-pg/Outbox`,
 * or anything with the same `append`.
 *
 * @category models
 * @since 0.1.0
 */
export interface Appender<E, I> {
  readonly append: (rows: ReadonlyArray<Row>) => Effect.Effect<void, E, I>;
}

/**
 * The stream an entry's events are recorded under: `<aggregate>:<id>`, so one
 * aggregate instance is one stream and the drain's dedupe key is
 * `(stream, version, index)`.
 *
 * @category constructors
 * @since 0.1.0
 */
export const streamOf = (entry: Pick<Entry, "aggregate" | "id">): string =>
  `${entry.aggregate}:${entry.id}`;

/**
 * The rows for one outbox entry, its events in order.
 *
 * @category constructors
 * @since 0.1.0
 */
export const rowsOf = (entry: Entry): ReadonlyArray<Row> =>
  Arr.map(entry.events, (event, eventIndex) => ({
    stream: streamOf(entry),
    streamVersion: entry.version,
    eventIndex,
    type: event._tag,
    payload: event.payload,
  }));

/**
 * `Outbox` over `outbox.append`, on the open `CurrentTransaction`
 * (`AGG-002`). A driver failure is `TransientFailure` when a retry may
 * succeed, a defect otherwise; called outside a transaction, it dies.
 *
 * @category layers
 * @since 0.1.0
 */
export const layer = <E, I>(options: {
  readonly outbox: Appender<E, I>;
  readonly CurrentTransaction: Context.Key<I, unknown>;
}): Layer.Layer<Outbox> => {
  const { outbox, CurrentTransaction } = options;
  return Layer.succeed(
    Outbox,
    Outbox.of({
      record: (entry: Entry) =>
        Effect.flatMap(currentTransaction(CurrentTransaction, "Outbox"), (open) =>
          outbox
            .append(rowsOf(entry))
            .pipe(Effect.provideService(CurrentTransaction, open), Effect.catch(fromDriverError)),
        ).pipe(Effect.withSpan("Outbox.record")),
    }),
  );
};
