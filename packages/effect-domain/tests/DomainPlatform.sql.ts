/** The platform over Effect's SQL client, on tables emptied for each test. */
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import * as SqlDomainStore from "@thomasfosterau/effect-domain/SqlDomainStore";
import * as SqlOutbox from "@thomasfosterau/effect-domain/SqlOutbox";
import * as SqlRepository from "@thomasfosterau/effect-domain/SqlRepository";
import * as SqlTransaction from "@thomasfosterau/effect-domain/SqlTransaction";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Driver } from "./Sql.suite.ts";
import * as OntologySuite from "./DomainOntology.suite.ts";
import { Accounts, contract, transactions, Users } from "./DomainPlatform.suite.ts";

const tables = (jsonType: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.forEach(
        [
          "accounts",
          "users",
          "works",
          "effect_domain_outbox",
          "platform_streams",
          "platform_entries",
          "platform_receipts",
          "platform_consumers",
        ],
        (table) => sql`DROP TABLE IF EXISTS ${sql(table)}`,
        { concurrency: 1 },
      );
      yield* sql.unsafe(
        `CREATE TABLE accounts (id TEXT PRIMARY KEY, version BIGINT NOT NULL, state ${jsonType} NOT NULL)`,
      );
      yield* sql.unsafe(
        `CREATE TABLE works (id TEXT PRIMARY KEY, version BIGINT NOT NULL, state ${jsonType} NOT NULL)`,
      );
      yield* sql`CREATE TABLE users (
        id TEXT PRIMARY KEY,
        version BIGINT NOT NULL,
        email TEXT NOT NULL,
        CONSTRAINT users_email_unique UNIQUE (email)
      )`;
      yield* SqlOutbox.createTable();
      yield* SqlDomainStore.createTables({ prefix: "platform_" });
    }),
  );

/** The platform's ports on `client`, with the tables already made. */
export const platform = Layer.provideMerge(
  DomainPlatform.layer([Accounts, Users, OntologySuite.Works], {
    attempts: 10,
    pollInterval: "5 millis",
  }),
  Layer.mergeAll(
    SqlTransaction.layer,
    SqlOutbox.layer(),
    SqlDomainStore.layer({ prefix: "platform_" }),
    SqlRepository.layer(Accounts, { table: "accounts" }),
    SqlRepository.layer(OntologySuite.Works, { table: "works" }),
    SqlRepository.layer(Users, {
      table: "users",
      columns: Schema.Struct({ email: Schema.String }),
    }),
  ),
);

/** {@link platform} on a client of its own, with empty tables. */
export const fresh = ({ client, jsonType }: Pick<Driver, "client" | "jsonType">) =>
  Layer.provideMerge(platform, Layer.provideMerge(tables(jsonType), Layer.fresh(client)));

export const suite = (driver: Pick<Driver, "client" | "jsonType">) => {
  contract(() => ({ platform: fresh(driver), settle: Effect.void }));
  transactions(() => fresh(driver));
  OntologySuite.contract(() => ({ platform: fresh(driver), settle: Effect.void }));
  OntologySuite.stamped(() => fresh(driver));
};
