/**
 * Runs after the kernel's global setup, which creates the run's database and
 * names it in `DATABASE_URL_TEST`: applies the example's migrations to it.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { applyMigrations } from "@thomasfosterau/effect-drizzle-ext-pg/Migrations";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as SqlClient from "effect/sql/SqlClient";
import { DatabaseClient } from "./support.ts";

const migrate = Effect.fn("migrate")(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The document table's hash is `digest(…)`.
  yield* sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
  yield* applyMigrations(`${import.meta.dirname}/../../migrations`);
});

export default function setup(): Promise<void> {
  const runtime = ManagedRuntime.make(
    Layer.merge(DatabaseClient, NodeServices.layer).pipe(
      // Read after the kernel's setup has set the variable.
      Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv())),
    ),
  );
  return runtime.runPromise(migrate()).then(() => runtime.dispose());
}
