/** The suite's client, on the database the global setup provisioned. */
import * as PgClient from "@effect/sql-pg/PgClient";
import * as Config from "effect/Config";

export const client = PgClient.layerConfig({ url: Config.Redacted("DATABASE_URL_TEST") });
