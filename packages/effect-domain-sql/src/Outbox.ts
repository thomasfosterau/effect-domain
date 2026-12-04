/**
 * The kernel's `Outbox` on one table through `SqlClient`: a row per event,
 * written in the command's transaction, in recording order.
 *
 * @since 0.1.0
 */
import type { Entry } from "@thomasfosterau/effect-domain/Outbox";
import { Outbox } from "@thomasfosterau/effect-domain/Outbox";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { fromSqlError, openClient } from "./Transaction.ts";

/**
 * Where the outbox lives.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options {
  /** The outbox table. Default `effect_domain_outbox`. */
  readonly table?: string;
}

const tableOf = (options: Options): string => options.table ?? "effect_domain_outbox";

/**
 * One outbox row: an event of an accepted command. `(aggregate, aggregate_id,
 * version, event_index)` is the key consumers dedupe on; `position` orders the
 * whole table, as recorded.
 *
 * @category models
 * @since 0.1.0
 */
// A type alias, not an interface: `sql.insert` takes records with an index signature.
export type Row = {
  readonly aggregate: string;
  readonly aggregate_id: string;
  readonly version: bigint;
  readonly event_index: number;
  readonly event_type: string;
  /**
   * The event's encoded payload, as JSON text. Its event schema must encode to
   * a JSON value: a `bigint` in an encoded payload is a defect.
   */
  readonly payload: string;
};

const encodePayload = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/**
 * The rows `entry` records, one per event in order. A payload that is not a
 * JSON value is a defect.
 *
 * @category constructors
 * @since 0.1.0
 */
export const rowsOf = (entry: Entry): Effect.Effect<ReadonlyArray<Row>> =>
  Effect.forEach(
    entry.events,
    (event, index) =>
      Effect.map(Effect.orDie(encodePayload(event.payload)), (payload) => ({
        aggregate: entry.aggregate,
        aggregate_id: entry.id,
        version: entry.version,
        event_index: index,
        event_type: event._tag,
        payload,
      })),
    { concurrency: 1 },
  );

/**
 * Creates the outbox table if it is missing, for a migration to run:
 * `position` is an identity (PostgreSQL) or `AUTOINCREMENT` (SQLite) key, the
 * payload `jsonb` or text.
 *
 * @category migrations
 * @since 0.1.0
 */
export const createTable = (
  options: Options = {},
): Effect.Effect<void, SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = sql(tableOf(options));
    const key = sql.unsafe("UNIQUE (aggregate, aggregate_id, version, event_index)");
    yield* sql.onDialectOrElse({
      pg: () => sql`CREATE TABLE IF NOT EXISTS ${table} (
        position BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        aggregate TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        version BIGINT NOT NULL,
        event_index INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload JSONB NOT NULL,
        ${key}
      )`,
      orElse: () => sql`CREATE TABLE IF NOT EXISTS ${table} (
        position INTEGER PRIMARY KEY AUTOINCREMENT,
        aggregate TEXT NOT NULL,
        aggregate_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        event_index INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        ${key}
      )`,
    });
  });

/**
 * `Outbox` on `options.table`, through the `SqlClient` in context: `record`
 * inserts an entry's rows on the open transaction, so they commit or roll back
 * with the state they explain (`AGG-002`). It requires `InTransaction` and dies
 * outside a `SqlClient` transaction (`TX-002`); a driver failure goes through
 * `fromSqlError`.
 *
 * @category layers
 * @since 0.1.0
 */
export const layer = (options: Options = {}): Layer.Layer<Outbox, never, SqlClient.SqlClient> =>
  Layer.effect(
    Outbox,
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient;
      const table = tableOf(options);
      return Outbox.of({
        record: Effect.fn("Outbox.record")(function* (entry: Entry) {
          const sql = yield* openClient(client, "Outbox");
          const rows = yield* rowsOf(entry);
          if (Arr.isReadonlyArrayNonEmpty(rows)) {
            yield* sql`INSERT INTO ${sql(table)} ${sql.insert(rows)}`.pipe(
              Effect.catch(fromSqlError),
            );
          }
        }),
      });
    }),
  );
