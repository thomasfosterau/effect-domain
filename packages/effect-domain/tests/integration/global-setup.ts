/**
 * Provisions the suite's database: an explicit `DATABASE_URL_TEST` is used
 * as-is; otherwise a fresh database on the server the `PG*` variables name
 * (as CI sets them), dropped after the run. The forks inherit its URL in
 * `DATABASE_URL_TEST`.
 */
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";

// oxlint-disable-next-line effect/avoid-process-env -- vitest's global setup runs before any Effect runtime.
const env = process.env;

/** The server the `PG*` variables name, with libpq's defaults. */
const serverFromEnv = () => ({
  host: env.PGHOST ?? "localhost",
  port: Number(env.PGPORT ?? 5432),
  username: env.PGUSER ?? "postgres",
  password: Redacted.make(env.PGPASSWORD ?? ""),
});

export default function setup(): Promise<() => Promise<void>> {
  if (env.DATABASE_URL_TEST !== undefined) {
    return Promise.resolve(() => Promise.resolve());
  }
  const server = serverFromEnv();
  const name = `effect_domain_sql_${process.pid}_${process.hrtime.bigint()}`;
  const runtime = ManagedRuntime.make(PgClient.layer({ ...server, database: "postgres" }));
  const run = (statement: string) =>
    Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement));
  const credentials = `${encodeURIComponent(server.username)}:${encodeURIComponent(Redacted.value(server.password))}`;
  return runtime.runPromise(run(`CREATE DATABASE ${name}`)).then(() => {
    env.DATABASE_URL_TEST = `postgres://${credentials}@${server.host}:${server.port}/${name}`;
    return () =>
      runtime
        .runPromise(run(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`))
        .then(() => runtime.dispose());
  });
}
