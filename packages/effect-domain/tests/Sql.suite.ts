/**
 * The ports' contract suite, run against each driver: the SQLite one in the
 * unit suite and PostgreSQL in the integration one.
 */
import { it } from "@effect/vitest";
import {
  Aggregate,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Transaction,
} from "@thomasfosterau/effect-domain";
import { ConstraintViolated, StoredStateInvalid } from "@thomasfosterau/effect-domain/Errors";
import { InTransaction } from "@thomasfosterau/effect-domain/Transaction";
import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";
import { expect } from "vite-plus/test";
import { change } from "./fixtures/change.ts";
import {
  Counter,
  counterTable,
  Increment,
  Negative,
  Note,
  Open,
  Retag,
  Write,
} from "./fixtures/SqlCounter.ts";

export interface Driver {
  /** A client on an empty or reset database. */
  readonly client: Layer.Layer<SqlClient.SqlClient, SqlError | Config.ConfigError>;
  /** The JSON column type for the note's state. */
  readonly jsonType: string;
  /** The name the driver reports for the counters' unique title. */
  readonly uniqueTitle: string;
}

const tables = (jsonType: string): Effect.Effect<void, SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE IF EXISTS counters`;
    yield* sql`DROP TABLE IF EXISTS notes`;
    yield* sql`DROP TABLE IF EXISTS effect_domain_outbox`;
    yield* sql`CREATE TABLE counters (
      id TEXT PRIMARY KEY,
      version BIGINT NOT NULL,
      title TEXT NOT NULL,
      count INTEGER NOT NULL,
      CONSTRAINT counters_title_unique UNIQUE (title),
      CONSTRAINT counters_count_nonnegative CHECK (count >= 0)
    )`;
    yield* sql.unsafe(
      `CREATE TABLE notes (id TEXT PRIMARY KEY, version BIGINT NOT NULL, state ${jsonType} NOT NULL)`,
    );
    yield* SqlOutbox.createTable();
  });

const ports = Layer.mergeAll(
  SqlTransaction.layer,
  SqlOutbox.layer(),
  SqlRepository.layer(Counter, counterTable),
  SqlRepository.layer(Note, { table: "notes" }),
);

const execute = (command: Open | Increment, id = "c-1") =>
  Transaction.atomically(Aggregate.execute(Counter, id, command));

const load = (id = "c-1") =>
  Transaction.atomically(Counter.Repository.use((repo) => repo.load(id)));

const outbox = Effect.flatMap(
  SqlClient.SqlClient,
  (sql) =>
    sql<{
      readonly aggregate_id: string;
      readonly version: unknown;
      readonly event_index: number;
      readonly event_type: string;
      readonly payload: unknown;
    }>`SELECT aggregate_id, version, event_index, event_type, payload FROM effect_domain_outbox ORDER BY position`,
);

/** A payload as text (SQLite) or `jsonb` (PostgreSQL). */
const decodePayload = Schema.decodeUnknownEffect(
  Schema.Union([Schema.fromJsonString(Schema.Unknown), Schema.Unknown]),
);

const errorTag = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Option.map(Exit.findErrorOption(exit), (error) => error._tag),
  );

export const suite = (driver: Driver) => {
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.andThen(tables(driver.jsonType), effect).pipe(
      Effect.provide(Layer.provideMerge(ports, Layer.fresh(driver.client))),
    );

  it.effect("creates at version 0 and records the events in the same transaction", () =>
    provide(
      Effect.gen(function* () {
        expect((yield* execute(new Open({ title: "Visitors" }))).version).toBe(0n);
        expect((yield* execute(new Increment({ by: 2 }))).version).toBe(1n);
        expect(yield* load()).toEqual(
          Option.some({ state: { title: "Visitors", count: 2 }, version: 1n }),
        );
        const rows = yield* outbox;
        expect(
          rows.map((row) => [BigInt(String(row.version)), row.event_index, row.event_type]),
        ).toEqual([
          [0n, 0, "Opened"],
          [1n, 0, "Incremented"],
        ]);
        expect(yield* decodePayload(rows[1]?.payload)).toEqual({
          _tag: "Incremented",
          by: 2,
        });
      }),
    ),
  );

  it.effect("loads an unknown id as absent", () =>
    provide(Effect.map(load("missing"), (loaded) => expect(loaded).toEqual(Option.none()))),
  );

  it.effect("stores a state without columns as JSON, bigints included", () =>
    provide(
      Effect.gen(function* () {
        yield* Transaction.atomically(
          Aggregate.execute(Note, "n-1", new Write({ tags: ["a"], at: 12n })),
        );
        const loaded = yield* Transaction.atomically(
          Note.Repository.use((repo) => repo.load("n-1")),
        );
        expect(loaded).toEqual(Option.some({ state: { tags: ["a"], at: 12n }, version: 0n }));
      }),
    ),
  );

  /** A note row written as the application's older code did, its state as JSON text. */
  const storeNote = (id: string, state: Schema.Json) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const text = yield* Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(state);
      yield* sql`INSERT INTO notes (id, version, state) VALUES (${id}, ${0}, ${text})`;
    });
  const loadNote = (id: string) =>
    Transaction.atomically(Note.Repository.use((repo) => repo.load(id)));

  it.effect("upgrades an older stored shape on load, and saves the current shape", () =>
    provide(
      Effect.gen(function* () {
        yield* storeNote("n-1", { tags: ["old"] });
        expect(yield* loadNote("n-1")).toEqual(
          Option.some({ state: { tags: ["old"], at: 0n }, version: 0n }),
        );
        yield* Transaction.atomically(Aggregate.execute(Note, "n-1", new Retag({ tags: ["new"] })));
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ readonly state: unknown }>`SELECT state FROM notes`;
        const stored = yield* Schema.decodeUnknownEffect(
          Schema.Union([Schema.fromJsonString(Schema.Unknown), Schema.Unknown]),
        )(row?.state);
        expect(stored).toEqual({ tags: ["new"], at: "0" });
      }),
    ),
  );

  it.effect("loads only the id, version and state columns", () =>
    provide(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`ALTER TABLE counters ADD COLUMN search TEXT`;
        yield* execute(new Open({ title: "Visitors" }));
        yield* Transaction.atomically(
          Aggregate.execute(Note, "n-1", new Write({ tags: ["a"], at: 1n })),
        );
        const selects: Array<string> = [];
        const recording: Statement.Transformer = (statement) =>
          Effect.sync(() => {
            const [text] = statement.compile();
            if (text.startsWith("SELECT")) selects.push(text);
            return statement;
          });
        yield* Effect.all([load(), loadNote("n-1")], { concurrency: 1 }).pipe(
          Effect.provideService(Statement.CurrentTransformer, recording),
        );
        expect(selects.map((text) => text.replace(/[`"]/gu, ""))).toEqual([
          expect.stringMatching(/^SELECT id,version,title,count FROM counters WHERE/u),
          expect.stringMatching(/^SELECT id,version,state FROM notes WHERE/u),
        ]);
      }),
    ),
  );

  it.effect("fails StoredStateInvalid for a stored row that no longer decodes", () =>
    provide(
      Effect.gen(function* () {
        yield* storeNote("n-2", { tags: 3 });
        const failure = yield* Effect.flip(loadNote("n-2"));
        expect(failure).toBeInstanceOf(StoredStateInvalid);
        expect(failure).toMatchObject({ aggregate: "Note", id: "n-2" });
        expect(
          yield* errorTag(
            Transaction.atomically(Aggregate.execute(Note, "n-2", new Retag({ tags: ["new"] }))),
          ),
        ).toEqual(Option.some("StoredStateInvalid"));
      }),
    ),
  );

  it.effect("fails VersionConflict for a taken id and for a stale version (AGG-001)", () =>
    provide(
      Effect.gen(function* () {
        const save = (expected: Option.Option<bigint>, title = "Visitors") =>
          Transaction.atomically(
            Counter.Repository.use((repo) =>
              repo.save({ id: "c-1", expected, state: { title, count: 1 }, change }),
            ),
          );
        expect(yield* save(Option.none())).toBe(0n);
        expect(yield* errorTag(save(Option.none(), "Other"))).toEqual(
          Option.some("VersionConflict"),
        );
        expect(yield* save(Option.some(0n))).toBe(1n);
        expect(yield* errorTag(save(Option.some(0n)))).toEqual(Option.some("VersionConflict"));
        expect(yield* errorTag(execute(new Increment({ by: 1 }), "missing"))).toEqual(
          Option.some("AggregateNotFound"),
        );
      }),
    ),
  );

  it.effect(
    "fails with the declared rejection for a broken CHECK and writes nothing (AGG-003)",
    () =>
      provide(
        Effect.gen(function* () {
          yield* execute(new Open({ title: "Visitors" }));
          const exit = yield* Effect.exit(execute(new Increment({ by: -1 })));
          expect(Exit.findErrorOption(exit)).toEqual(Option.some(new Negative({ count: -1 })));
          expect(Option.map(yield* load(), ({ version }) => version)).toEqual(Option.some(0n));
          expect(yield* outbox).toHaveLength(1);
        }),
      ),
  );

  it.effect("reports a broken unique constraint by name as ConstraintViolated", () =>
    provide(
      Effect.gen(function* () {
        yield* execute(new Open({ title: "Visitors" }));
        const exit = yield* Effect.exit(
          Transaction.atomically(
            Counter.Repository.use((repo) =>
              repo.save({
                id: "c-2",
                expected: Option.none(),
                state: { title: "Visitors", count: 0 },
                change,
              }),
            ),
          ),
        );
        const error = Exit.findErrorOption(exit);
        expect(Option.map(error, (entry) => entry._tag)).toEqual(Option.some("ConstraintViolated"));
        expect(
          Option.map(error, (entry) =>
            Schema.is(ConstraintViolated)(entry) ? [entry.constraint, entry.table] : [],
          ),
        ).toEqual(Option.some([driver.uniqueTitle, Option.some("counters")]));
      }),
    ),
  );

  it.effect(
    "rolls everything back when the work fails, and a nested one to its SAVEPOINT (TX-001)",
    () =>
      provide(
        Effect.gen(function* () {
          const failed = yield* Effect.exit(
            Transaction.atomically(
              Effect.andThen(
                Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" })),
                Effect.fail("abandoned" as const),
              ),
            ),
          );
          expect(Exit.isFailure(failed)).toBe(true);
          expect(yield* load()).toEqual(Option.none());
          expect(yield* outbox).toHaveLength(0);

          const inner = yield* Transaction.atomically(
            Effect.gen(function* () {
              yield* Aggregate.execute(Counter, "c-1", new Open({ title: "Visitors" }));
              return yield* Effect.exit(
                Transaction.atomically(
                  Effect.andThen(
                    Aggregate.execute(Counter, "c-1", new Increment({ by: 1 })),
                    Effect.fail("abandoned" as const),
                  ),
                ),
              );
            }),
          );
          expect(Exit.isFailure(inner)).toBe(true);
          expect(yield* load()).toEqual(
            Option.some({ state: { title: "Visitors", count: 0 }, version: 0n }),
          );
          expect(yield* outbox).toHaveLength(1);
        }),
      ),
  );

  it.effect("runs several aggregates' commands in one transaction", () =>
    provide(
      Effect.gen(function* () {
        yield* Transaction.atomically(
          Effect.all(
            [
              Aggregate.execute(Counter, "c-1", new Open({ title: "One" })),
              Aggregate.execute(Counter, "c-2", new Open({ title: "Two" })),
              Aggregate.execute(Note, "n-1", new Write({ tags: [], at: 0n })),
            ],
            { concurrency: 1 },
          ),
        );
        expect(yield* outbox).toHaveLength(3);
      }),
    ),
  );

  it.effect("dies with NoOpenTransaction outside a SqlClient transaction (TX-002)", () =>
    provide(
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          Counter.Repository.use((repo) => repo.load("c-1")).pipe(
            Effect.provideService(InTransaction, { backend: "elsewhere" }),
          ),
        );
        expect(Exit.hasDies(exit)).toBe(true);
      }),
    ),
  );
};
