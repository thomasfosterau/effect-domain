/**
 * Provisions the suite's database with effect-drizzle-ext-pg's
 * `provisionTestDatabase`: an explicit `DATABASE_URL_TEST` / `DATABASE_URL`
 * is used as-is; otherwise a fresh database on a reachable local server (the
 * `PG*` variables), or a container through Testcontainers, migrated with
 * `tests/fixtures/migrations`. Runs once, before the forks, which inherit
 * `DATABASE_URL_TEST`.
 */

import * as NodeServices from "@effect/platform-node/NodeServices";
import { provisionTestDatabase } from "@thomasfosterau/effect-drizzle-ext-pg/Testing";
import * as Exit from "effect/Exit";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";

const MIGRATIONS_DIR = `${import.meta.dirname}/../fixtures/migrations`;

export default async function setup(): Promise<() => Promise<void>> {
  const runtime = ManagedRuntime.make(NodeServices.layer);
  const scope = await runtime.runPromise(Scope.make());
  const database = await runtime.runPromise(
    provisionTestDatabase({
      // oxlint-disable-next-line effect/avoid-process-env -- vitest's global setup runs before any Effect runtime.
      env: process.env,
      migrationsDir: MIGRATIONS_DIR,
      dbNamePrefix: "effect_domain_drizzle_pg",
      image: "postgres:17",
    }).pipe(Scope.provide(scope)),
  );
  // oxlint-disable-next-line effect/avoid-process-env -- the forks read it through Config.
  process.env.DATABASE_URL_TEST = Redacted.value(database.url);
  return async () => {
    await runtime.runPromise(Scope.close(scope, Exit.void));
    await runtime.dispose();
  };
}
