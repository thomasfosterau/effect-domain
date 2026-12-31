/**
 * The `DomainStore` port on four tables through `SqlClient`: streams, their
 * entries, command receipts and each model's consumers. Experimental.
 *
 * @since 0.3.0
 */
import type { Address, Head, Range, Save } from "./DomainStore.ts";
import { DomainStore, emptyHead } from "./DomainStore.ts";
import { VersionConflict } from "./Errors.ts";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { fromSqlError, openClient } from "./SqlTransaction.ts";

/**
 * Where the store lives.
 *
 * @category models
 * @since 0.3.0
 */
export interface Options {
  /**
   * What every table's name starts with: `<prefix>streams`, `<prefix>entries`,
   * `<prefix>receipts` and `<prefix>consumers`. Default `effect_domain_`.
   */
  readonly prefix?: string;
}

const tablesOf = ({ prefix = "effect_domain_" }: Options) => ({
  streams: `${prefix}streams`,
  entries: `${prefix}entries`,
  receipts: `${prefix}receipts`,
  consumers: `${prefix}consumers`,
});

/**
 * Creates the tables if they are missing, for a migration to run. A JSON
 * value is `jsonb` on PostgreSQL and text elsewhere.
 *
 * @category migrations
 * @since 0.3.0
 */
export const createTables = (
  options: Options = {},
): Effect.Effect<void, SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables = tablesOf(options);
    const json = sql.onDialectOrElse({
      pg: () => sql.unsafe("JSONB"),
      orElse: () => sql.unsafe("TEXT"),
    });
    yield* sql`CREATE TABLE IF NOT EXISTS ${sql(tables.streams)} (
      model TEXT NOT NULL,
      source TEXT NOT NULL,
      stream_key TEXT NOT NULL,
      revision INTEGER NOT NULL,
      version INTEGER NOT NULL,
      snapshot ${json},
      PRIMARY KEY (model, source, stream_key)
    )`;
    yield* sql`CREATE TABLE IF NOT EXISTS ${sql(tables.entries)} (
      model TEXT NOT NULL,
      source TEXT NOT NULL,
      stream_key TEXT NOT NULL,
      seq INTEGER NOT NULL,
      entry ${json} NOT NULL,
      PRIMARY KEY (model, source, stream_key, seq)
    )`;
    yield* sql`CREATE TABLE IF NOT EXISTS ${sql(tables.receipts)} (
      model TEXT NOT NULL,
      source TEXT NOT NULL,
      stream_key TEXT NOT NULL,
      command_id TEXT NOT NULL,
      result ${json} NOT NULL,
      PRIMARY KEY (model, source, stream_key, command_id)
    )`;
    yield* sql`CREATE TABLE IF NOT EXISTS ${sql(tables.consumers)} (
      model TEXT NOT NULL,
      consumer TEXT NOT NULL,
      PRIMARY KEY (model, consumer)
    )`;
  });

const Json = Schema.fromJsonString(Schema.Json);
const encodeJson = (value: Schema.Json) => Effect.orDie(Schema.encodeEffect(Json)(value));
const decodeJson = (text: string) => Effect.orDie(Schema.decodeEffect(Json)(text));

/** A stream's row, its snapshot as JSON text. */
interface HeadRow {
  readonly revision: number;
  readonly version: number;
  readonly snapshot: unknown;
}

// Type aliases, not interfaces: `sql.insert` takes records with an index signature.
type EntryRow = {
  readonly model: string;
  readonly source: string;
  readonly stream_key: string;
  readonly seq: number;
  readonly entry: string;
};
type ConsumerRow = { readonly model: string; readonly consumer: string };

const headOf = (rows: ReadonlyArray<HeadRow>) =>
  Option.match(Array.head(rows), {
    onNone: () => Effect.succeed(emptyHead),
    onSome: ({ revision, version, snapshot }) =>
      Option.match(Option.filter(Option.fromNullishOr(snapshot), Schema.is(Schema.String)), {
        onNone: (): Effect.Effect<Head> =>
          Effect.succeed({ revision, version, snapshot: Option.none() }),
        onSome: (text) =>
          Effect.map(decodeJson(text), (value) => ({
            revision,
            version,
            snapshot: Option.some(value),
          })),
      }),
  });

const conflict = ({ source, key }: Address) => new VersionConflict({ aggregate: source, id: key });

/**
 * `DomainStore` on the tables {@link createTables} makes, through the
 * `SqlClient` in context. Every operation runs on the open transaction and
 * dies outside one (`TX-002`). `open` locks the stream's row until the
 * transaction ends, adding it first when it is missing: a row lock on
 * PostgreSQL, the database's write lock on SQLite.
 *
 * @category layers
 * @since 0.3.0
 */
export const layer = (
  options: Options = {},
): Layer.Layer<DomainStore, never, SqlClient.SqlClient> =>
  Layer.effect(
    DomainStore,
    Effect.gen(function* () {
      const client = yield* SqlClient.SqlClient;
      const tables = tablesOf(options);
      const open = openClient(client, "DomainStore");
      /** A JSON column as text, so every driver returns it alike. */
      const text = (column: string) =>
        client.onDialectOrElse({
          pg: () => client`${client(column)}::text`,
          orElse: () => client(column),
        });
      const at = ({ model, source, key }: Address) =>
        client`model = ${model} AND source = ${source} AND stream_key = ${key}`;
      const forUpdate = client.onDialectOrElse({
        pg: () => client.unsafe("FOR UPDATE"),
        orElse: () => client.unsafe(""),
      });
      const heads = (address: Address, lock: typeof forUpdate) =>
        client<HeadRow>`SELECT revision, version, ${text("snapshot")} AS snapshot
          FROM ${client(tables.streams)} WHERE ${at(address)} ${lock}`;

      return DomainStore.of({
        open: Effect.fn("SqlDomainStore.open")(
          function* (address: Address) {
            const sql = yield* open;
            yield* sql`INSERT INTO ${sql(tables.streams)} (model, source, stream_key, revision, version)
            VALUES (${address.model}, ${address.source}, ${address.key}, 0, 0)
            ON CONFLICT (model, source, stream_key) DO NOTHING`;
            return yield* headOf(yield* heads(address, forUpdate));
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        head: Effect.fn("SqlDomainStore.head")(
          function* (address: Address) {
            yield* open;
            return yield* headOf(yield* heads(address, client.unsafe("")));
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        save: Effect.fn("SqlDomainStore.save")(
          function* (write: Save) {
            const sql = yield* open;
            const { address, expected, version, entries } = write;
            const snapshot = yield* Option.match(write.snapshot, {
              onNone: () => Effect.succeed(sql.literal("NULL")),
              onSome: (value) => Effect.map(encodeJson(value), (json) => sql`${json}`),
            });
            const updated = yield* sql<{ readonly revision: number }>`UPDATE ${sql(tables.streams)}
            SET revision = revision + 1, version = ${version}, snapshot = ${snapshot}
            WHERE ${at(address)} AND revision = ${expected} RETURNING revision`;
            if (Array.isReadonlyArrayEmpty(updated)) {
              return yield* conflict(address);
            }
            const rows: ReadonlyArray<EntryRow> = yield* Effect.forEach(
              entries,
              ({ seq, value }) =>
                Effect.map(encodeJson(value), (entry) => ({
                  model: address.model,
                  source: address.source,
                  stream_key: address.key,
                  seq,
                  entry,
                })),
              { concurrency: 1 },
            );
            if (Array.isReadonlyArrayNonEmpty(rows)) {
              yield* sql`INSERT INTO ${sql(tables.entries)} ${sql.insert(rows)}`;
            }

            return expected + 1;
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        // The lock `open` took keeps the stream as it was read.
        confirm: () => Effect.asVoid(open),
        entries: Effect.fn("SqlDomainStore.entries")(
          function* (address: Address, range: Range) {
            const sql = yield* open;
            const { after, limit, order = "asc" } = range;
            const past =
              after === undefined
                ? sql.unsafe("")
                : order === "asc"
                  ? sql`AND seq > ${after}`
                  : sql`AND seq < ${after}`;
            const rows = yield* sql<{ readonly seq: number; readonly entry: string }>`
            SELECT seq, ${text("entry")} AS entry FROM ${sql(tables.entries)}
            WHERE ${at(address)} ${past}
            ORDER BY seq ${sql.unsafe(order === "asc" ? "ASC" : "DESC")}
            ${limit === undefined ? sql.unsafe("") : sql`LIMIT ${limit}`}`;
            return yield* Effect.forEach(
              rows,
              ({ seq, entry }) => Effect.map(decodeJson(entry), (value) => ({ seq, value })),
              { concurrency: 1 },
            );
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        receipt: Effect.fn("SqlDomainStore.receipt")(
          function* (address: Address, commandId: string) {
            const sql = yield* open;
            const rows = yield* sql<{ readonly result: string }>`
            SELECT ${text("result")} AS result FROM ${sql(tables.receipts)}
            WHERE ${at(address)} AND command_id = ${commandId}`;
            return yield* Option.match(Array.head(rows), {
              onNone: () => Effect.succeedNone,
              onSome: ({ result }) => Effect.asSome(decodeJson(result)),
            });
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        recordReceipt: Effect.fn("SqlDomainStore.recordReceipt")(
          function* (address: Address, commandId: string, result: Schema.Json) {
            const sql = yield* open;
            const json = yield* encodeJson(result);
            const inserted = yield* sql`INSERT INTO ${sql(tables.receipts)}
            (model, source, stream_key, command_id, result)
            VALUES (${address.model}, ${address.source}, ${address.key}, ${commandId}, ${json})
            ON CONFLICT (model, source, stream_key, command_id) DO NOTHING RETURNING command_id`;

            return Array.isReadonlyArrayEmpty(inserted)
              ? yield* conflict(address)
              : yield* Effect.void;
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        hasEntries: Effect.fn("SqlDomainStore.hasEntries")(
          function* (model: string, source: string) {
            const sql = yield* open;
            const rows = yield* sql`SELECT seq FROM ${sql(tables.entries)}
            WHERE model = ${model} AND source = ${source} LIMIT 1`;

            return Array.isReadonlyArrayNonEmpty(rows);
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        consumers: Effect.fn("SqlDomainStore.consumers")(
          function* (model: string) {
            const sql = yield* open;
            const rows = yield* sql<{ readonly consumer: string }>`
            SELECT consumer FROM ${sql(tables.consumers)} WHERE model = ${model} ORDER BY consumer`;

            return Array.map(rows, ({ consumer }) => consumer);
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
        setConsumers: Effect.fn("SqlDomainStore.setConsumers")(
          function* (model: string, consumers: ReadonlyArray<string>) {
            const sql = yield* open;
            yield* sql`DELETE FROM ${sql(tables.consumers)} WHERE model = ${model}`;
            const rows: ReadonlyArray<ConsumerRow> = Array.map(consumers, (consumer) => ({
              model,
              consumer,
            }));
            if (Array.isReadonlyArrayNonEmpty(rows)) {
              yield* sql`INSERT INTO ${sql(tables.consumers)} ${sql.insert(rows)}
              ON CONFLICT (model, consumer) DO NOTHING`;
            }
          },
          Effect.catchTag("SqlError", fromSqlError),
        ),
      });
    }),
  );
