/**
 * The contract suite on node:sqlite, a fresh in-memory database per test.
 */
import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { describe } from "vite-plus/test";
import { suite } from "./Sql.suite.ts";

describe("on SQLite", () => {
  suite({
    client: SqliteClient.layer({ filename: ":memory:" }),
    jsonType: "TEXT",
    uniqueTitle: "counters.title",
  });
});
