/**
 * The integration suite's tables: a one-leaf version-chain tree (`counter`)
 * in the `domain` schema and an outbox table shaped like
 * effect-drizzle-ext-pg's. Regenerate `migrations/` with
 * `vp exec drizzle-kit generate --config tests/fixtures/drizzle.config.ts --name <slug>`
 * from this package.
 *
 * @module packages/effect-domain-drizzle-pg/tests/fixtures/schema
 */

import { dbColumn, defineTree } from "@thomasfosterau/effect-drizzle-ext/Annotation";
import type { ColumnBuilders } from "@thomasfosterau/effect-drizzle-ext/Derive";
import { makeTreeTables } from "@thomasfosterau/effect-drizzle-ext/VersionedChain";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";
import * as Schema from "effect/Schema";

/** The fixture's own Postgres schema, exported so drizzle-kit creates it. */
export const domain = pgSchema("domain");

export const counterTree = defineTree({
  counter: {
    leaf: {
      title: dbColumn(Schema.String, { column: "title", pg: "text", notNull: true }),
      count: dbColumn(Schema.Int, { column: "count", pg: "integer", notNull: true }),
    },
  },
});

export const counterTables = makeTreeTables(counterTree, {
  schema: domain,
  builders: {
    text: (column: string) => text(column),
    integer: (column: string) => integer(column),
  } satisfies ColumnBuilders<"text" | "integer">,
  levels: {
    // A constraint the aggregate maps to its own rejection.
    counter: {
      extraConstraints: () => [check("counter_version_count_nonnegative", sql`"count" >= 0`)],
    },
  },
});

export const node = counterTables.root.identity;
export const nodeVersion = counterTables.root.version;
export const counter = counterTables.levels.counter.stable;
export const counterVersion = counterTables.levels.counter.version;

/** effect-drizzle-ext-pg's outbox columns, until a release ships `./Outbox`. */
export const outbox = domain.table(
  "outbox",
  {
    seq: bigint("seq", { mode: "bigint" }).primaryKey().generatedAlwaysAsIdentity(),
    stream: text("stream").notNull(),
    streamVersion: bigint("stream_version", { mode: "bigint" }).notNull(),
    eventIndex: integer("event_index").notNull(),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    unique("outbox_stream_event_unique").on(table.stream, table.streamVersion, table.eventIndex),
  ],
);
