import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import * as TestClock from "effect/testing/TestClock";
import {
  Aggregate,
  Archive,
  Audit,
  Decision,
  FieldRole,
  History,
  Ontology,
  Tenancy,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import {
  AggregateNotFound,
  InstanceArchived,
  StaleVersion,
  VersionNotFound,
} from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Ledgers, Open, Rename } from "./fixtures/Ledgers.ts";

const withLedgers = Testing.repository(Ledgers).pipe(Layer.provideMerge(Testing.layer));
const withStagedLedgers = Testing.repository(Ledgers).pipe(
  Layer.provideMerge(Testing.layerStaged()),
);

const run = (command: Aggregate.CommandOf<typeof Ledgers>) =>
  Transaction.atomically(Aggregate.execute(Ledgers, "l-1", command)).pipe(
    Tenancy.withTenant("acme"),
  );

const entries = (window: History.Window = { limit: 10 }) =>
  Transaction.atomically(Ledgers.History.use((history) => history.entries("l-1", window)));

const revertTo = (version: bigint, expected?: bigint) =>
  Transaction.atomically(
    Aggregate.revert(Ledgers, "l-1", {
      version,
      ...(expected !== undefined && { expected }),
      decide: (current, past) =>
        Effect.map(History.reapply(Ledgers, current, past), (next) => Decision.accept(next)),
    }),
  );

const inAcme = Tenancy.withTenant("acme");

/** Opened as "Petty cash" at 0n, renamed to "Float" at 1n. */
const renamed = Effect.andThen(
  run(new Open({ name: "Petty cash" })),
  run(new Rename({ name: "Float" })),
);

describe.each([
  ["interactive", withLedgers],
  ["staged", withStagedLedgers],
])("the change of each save (HISTORY-001), %s", (_, backend) => {
  it.effect("says what was done, when, by whom and why, newest first", () =>
    Effect.gen(function* () {
      yield* run(new Open({ name: "Petty cash" })).pipe(Audit.withActor("ada"));
      yield* TestClock.adjust("1 day");
      yield* run(new Rename({ name: "Float" })).pipe(
        History.withDetails({ note: "Clearer", minor: true, proposedBy: "grace" }),
      );
      yield* run(new Archive.Archive());
      yield* run(new Archive.Restore());

      const all = yield* entries().pipe(inAcme);
      expect(all.map(({ version, change }) => [version, change.action])).toEqual([
        [3n, "restore"],
        [2n, "archive"],
        [1n, "update"],
        [0n, "create"],
      ]);
      expect(all[3]?.change).toEqual({
        action: "create",
        at: DateTime.makeUnsafe(0),
        actor: Option.some("ada"),
        details: History.noDetails,
      });
      expect(all[2]?.change).toEqual({
        action: "update",
        at: DateTime.makeUnsafe(86_400_000),
        actor: Option.none(),
        details: { note: Option.some("Clearer"), minor: true, proposedBy: Option.some("grace") },
      });

      const page = yield* entries({ before: 3n, limit: 2 }).pipe(inAcme);
      expect(page.map(({ version }) => version)).toEqual([2n, 1n]);
    }).pipe(Effect.provide(backend)),
  );

  it.effect("reverts to a past version as a new one", () =>
    Effect.gen(function* () {
      yield* renamed;
      yield* TestClock.adjust("1 day");
      const reverted = yield* revertTo(0n, 1n).pipe(inAcme, Audit.withActor("ada"));
      expect(reverted.version).toBe(2n);
      expect(reverted.state.fields).toMatchObject({
        name: "Petty cash",
        tenantId: "acme",
        createdBy: Option.none(),
        updatedAt: DateTime.makeUnsafe(86_400_000),
        updatedBy: Option.some("ada"),
      });
      const [latest] = yield* entries({ limit: 1 }).pipe(inAcme);
      expect(latest).toMatchObject({ version: 2n, change: { action: "update" } });
    }).pipe(Effect.provide(backend)),
  );
});

describe("Aggregate.execute with an expected version (HISTORY-002)", () => {
  it.effect("fails StaleVersion before deciding, and writes nothing", () =>
    Effect.gen(function* () {
      yield* renamed;
      const rename = (expected: bigint) =>
        Transaction.atomically(
          Aggregate.execute(Ledgers, "l-1", new Rename({ name: "Till" }), { expected }),
        ).pipe(inAcme);
      expect(yield* Effect.flip(rename(0n))).toEqual(
        new StaleVersion({ aggregate: "Ledger", id: "l-1", expected: 0n, actual: 1n }),
      );
      expect(yield* entries().pipe(inAcme)).toHaveLength(2);
      expect((yield* rename(1n)).version).toBe(2n);
    }).pipe(Effect.provide(withLedgers)),
  );
});

describe("Aggregate.revert", () => {
  it.effect("fails typed for a missing instance, a missing version and a stale one", () =>
    Effect.gen(function* () {
      expect(yield* Effect.flip(revertTo(0n).pipe(inAcme))).toEqual(
        new AggregateNotFound({ aggregate: "Ledger", id: "l-1" }),
      );
      yield* renamed;
      expect(yield* Effect.flip(revertTo(7n).pipe(inAcme))).toEqual(
        new VersionNotFound({ aggregate: "Ledger", id: "l-1", version: 7n }),
      );
      expect(yield* Effect.flip(revertTo(0n, 0n).pipe(inAcme))).toEqual(
        new StaleVersion({ aggregate: "Ledger", id: "l-1", expected: 0n, actual: 1n }),
      );
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("needs an archived instance restored first, which one transaction can do", () =>
    Effect.gen(function* () {
      yield* renamed;
      yield* run(new Archive.Archive());
      expect(yield* Effect.flip(revertTo(0n).pipe(inAcme))).toEqual(
        new InstanceArchived({ aggregate: "Ledger", id: "l-1", command: "Revert" }),
      );
      const reverted = yield* Transaction.atomically(
        Effect.andThen(run(new Archive.Restore()), revertTo(0n)),
      ).pipe(inAcme);
      expect(reverted.version).toBe(4n);
      expect(reverted.state.fields).toMatchObject({
        name: "Petty cash",
        archivedAt: Option.none(),
      });
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("keeps another tenant out of the history (TENANT-001)", () =>
    Effect.gen(function* () {
      yield* renamed;
      const inGlobex = Tenancy.withTenant("globex");
      const past = Transaction.atomically(Ledgers.History.use((history) => history.at("l-1", 0n)));
      expect((yield* Effect.flip(entries().pipe(inGlobex)))._tag).toBe("CrossTenantAccess");
      expect((yield* Effect.flip(past.pipe(inGlobex)))._tag).toBe("CrossTenantAccess");
      expect((yield* Effect.flip(revertTo(0n).pipe(inGlobex)))._tag).toBe("CrossTenantAccess");
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("drops the versions of a transaction that fails (TX-001)", () =>
    Effect.gen(function* () {
      yield* renamed;
      yield* Effect.flip(
        Transaction.atomically(Effect.andThen(revertTo(0n), Effect.fail("later"))).pipe(inAcme),
      );
      expect(yield* entries().pipe(inAcme)).toHaveLength(2);
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("upgrades a past state stored in an older shape", () => {
    const Task = Schema.Struct({ title: Schema.String, priority: Schema.Finite });
    const Tasks = Aggregate.make("Task", {
      id: Schema.String,
      state: Task,
      stored: Schema.Union([
        Task,
        Schema.Struct({ title: Schema.String }).pipe(
          Schema.decodeTo(
            Schema.toType(Task),
            SchemaTransformation.transform({
              decode: ({ title }) => ({ title, priority: 0 }),
              encode: ({ title }) => ({ title }),
            }),
          ),
        ),
      ]),
      events: [],
    });
    return Effect.gen(function* () {
      const past = yield* Transaction.atomically(
        Tasks.History.use((history) => history.at("t-1", 0n)),
      );
      expect(Option.map(past, ({ state }) => state)).toEqual(
        Option.some({ title: "Ship", priority: 0 }),
      );
    }).pipe(
      Effect.provide(
        Testing.repository(Tasks, { givenStored: [["t-1", { title: "Ship" }]] }).pipe(
          Layer.provideMerge(Testing.layer),
        ),
      ),
    );
  });
});

describe("History.reapply", () => {
  const Work = Type.make("Work", {
    fields: {
      title: Schema.String,
      slug: FieldRole.writeOnce(Schema.String),
      blurb: Schema.optionalKey(Schema.String),
    },
  });
  const Book = Type.make("Book", {
    supertypes: [Work],
    fields: { title: Schema.String.check(Schema.isMinLength(3)), isbn: Schema.String },
  });
  const Works = Aggregate.forRoot(Work, {
    partition: Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] }),
    id: Schema.String,
    events: [],
  });
  const book = Type.of(Book, { title: "Emmma", slug: "emma", blurb: "A novel", isbn: "1" });

  it.effect("keeps the current type, its own fields and write-once ones (FIELD-002)", () =>
    Effect.gen(function* () {
      const past = Type.of(Work, { title: "Emma", slug: "old" });
      expect(yield* History.reapply(Works, book, past)).toEqual(
        Type.of(Book, { title: "Emma", slug: "emma", isbn: "1" }),
      );
    }),
  );

  it.effect("rejects a past value the current type no longer allows (TYPE-001)", () =>
    Effect.gen(function* () {
      const past = Type.of(Work, { title: "E", slug: "emma" });
      const error = yield* Effect.flip(History.reapply(Works, book, past));
      expect(error).toMatchObject({ _tag: "InvalidRefinement", from: "Work", to: "Book" });
    }),
  );
});
