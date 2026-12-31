/** Knowing when one connection waits for another's lock, for the race tests. */
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";

/** Succeeds once another backend in this database waits on a lock, polling for up to ten seconds. */
export const awaitBlockedWriter = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) => sql<{ readonly n: number }>`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`,
).pipe(
  Effect.filterOrFail(
    (rows) => Option.exists(Option.fromNullishOr(rows[0]), ({ n: count }) => count > 0),
    () => "no writer is blocked on a lock" as const,
  ),
  Effect.retry({ schedule: Schedule.spaced("5 millis"), times: 2_000 }),
);
