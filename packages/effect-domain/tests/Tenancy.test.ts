import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Query from "@thomasfosterau/effect-ext/Query";
import {
  Aggregate,
  Ontology,
  Read,
  Relationship,
  SqlOutbox,
  SqlRepository,
  SqlTransaction,
  Stamp,
  Tenancy,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import { CrossTenantAccess } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Backdate, Ledger, Ledgers, Open, Rename, Savings } from "./fixtures/Ledgers.ts";

const withLedgers = Testing.repository(Ledgers).pipe(Layer.provideMerge(Testing.layer));

const AllLedgers = Read.make("AllLedgers", {
  ontology: Ontology.make([Ledger, Savings]),
  type: Ledger,
});
const withLedgerReads = Testing.reads(AllLedgers).pipe(Layer.provideMerge(withLedgers));

const load = (id: string) =>
  Transaction.atomically(Ledgers.Repository.use((repo) => repo.load(id)));

const Person = Type.make("Person", { fields: { name: Schema.String, ...Tenancy.fields } });
const Post = Type.make("Post", {
  fields: {
    title: Schema.String,
    author: Relationship.one("Person", { inverse: "posts" }),
    ...Tenancy.fields,
  },
});
const Thing = Type.make("Thing", { fields: { label: Schema.String } });
const Secret = Type.make("Secret", { supertypes: [Thing], fields: { ...Tenancy.fields } });
const ontology = Ontology.make([Person, Post, Thing, Secret]);
const People = Read.make("People", { ontology, type: Person });
const Things = Read.make("Things", { ontology, type: Thing });

const instances = [
  { id: "u-1", instance: Type.of(Person, { name: "Ada", tenantId: "acme" }) },
  { id: "u-2", instance: Type.of(Person, { name: "Bo", tenantId: "globex" }) },
  { id: "p-1", instance: Type.of(Post, { title: "Ours", author: "u-1", tenantId: "acme" }) },
  // Another tenant's post naming this tenant's person, which no read here may see.
  { id: "p-2", instance: Type.of(Post, { title: "Theirs", author: "u-1", tenantId: "globex" }) },
  { id: "t-1", instance: Type.of(Thing, { label: "shared" }) },
  { id: "s-1", instance: Type.of(Secret, { label: "acme's", tenantId: "acme" }) },
];

const names = (rows: ReadonlyArray<{ readonly name: string }>) => rows.map((row) => row.name);
const post = Query.fields<{ readonly title: string }>();

const run = (id: string, command: Aggregate.CommandOf<typeof Ledgers>) =>
  Transaction.atomically(Aggregate.execute(Ledgers, id, command));

describe("Tenancy", () => {
  it("declares a tenant-scoped type by its tenant stamp, which its subtypes inherit", () => {
    expect(Stamp.fieldsOf(Ledger, "tenant")).toEqual(["tenantId"]);
    expect(Stamp.fieldsOf(Savings, "tenant")).toEqual(["tenantId"]);
  });

  it.effect("stamps a new instance with the current tenant", () =>
    Effect.gen(function* () {
      const opened = yield* run("l-1", new Open({ name: "Petty cash" })).pipe(
        Tenancy.withTenant("acme"),
      );
      expect(opened.state.fields.tenantId).toBe("acme");
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("rejects a create with no tenant in scope", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(run("l-1", new Open({ name: "Petty cash" })));
      expect(error).toEqual(new CrossTenantAccess({ aggregate: "Ledger", id: "l-1" }));
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("rejects a command from another tenant before deciding it", () =>
    Effect.gen(function* () {
      yield* run("l-1", new Open({ name: "Petty cash" })).pipe(Tenancy.withTenant("acme"));
      const elsewhere = yield* Effect.flip(
        run("l-1", new Rename({ name: "Mine now" })).pipe(Tenancy.withTenant("globex")),
      );
      expect(elsewhere).toBeInstanceOf(CrossTenantAccess);
      const unscoped = yield* Effect.flip(run("l-1", new Rename({ name: "Mine now" })));
      expect(unscoped).toBeInstanceOf(CrossTenantAccess);
      expect(yield* Testing.recorded).toHaveLength(1);
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("accepts a command from the instance's own tenant", () =>
    Effect.gen(function* () {
      yield* run("l-1", new Open({ name: "Petty cash" }));
      const renamed = yield* run("l-1", new Rename({ name: "Float" }));
      expect(renamed.version).toBe(1n);
      expect(renamed.state.fields.name).toBe("Float");
    }).pipe(Tenancy.withTenant("acme"), Effect.provide(withLedgers)),
  );

  it.effect("keeps the tenant a handler tries to change", () =>
    Effect.gen(function* () {
      yield* run("l-1", new Open({ name: "Petty cash" }));
      const backdated = yield* run("l-1", new Backdate());
      expect(backdated.state.fields.tenantId).toBe("acme");
    }).pipe(Tenancy.withTenant("acme"), Effect.provide(withLedgers)),
  );

  describe("loads", () => {
    it.effect("returns an instance only in its own tenant", () =>
      Effect.gen(function* () {
        yield* run("l-1", new Open({ name: "Petty cash" })).pipe(Tenancy.withTenant("acme"));
        const own = yield* load("l-1").pipe(Tenancy.withTenant("acme"));
        expect(Option.map(own, ({ state }) => state.fields.name)).toEqual(
          Option.some("Petty cash"),
        );
        const elsewhere = yield* Effect.flip(load("l-1").pipe(Tenancy.withTenant("globex")));
        expect(elsewhere).toEqual(new CrossTenantAccess({ aggregate: "Ledger", id: "l-1" }));
        expect(yield* Effect.flip(load("l-1"))).toBeInstanceOf(CrossTenantAccess);
        expect(yield* load("l-2").pipe(Tenancy.withTenant("globex"))).toEqual(Option.none());
      }).pipe(Effect.provide(withLedgers)),
    );

    it.effect("keeps another tenant's id taken", () =>
      Effect.gen(function* () {
        yield* run("l-1", new Open({ name: "Petty cash" })).pipe(Tenancy.withTenant("acme"));
        const taken = yield* Effect.flip(
          run("l-1", new Open({ name: "Mine" })).pipe(Tenancy.withTenant("globex")),
        );
        expect(taken).toBeInstanceOf(CrossTenantAccess);
      }).pipe(Effect.provide(withLedgers)),
    );

    it.effect("on SQL, refuses another tenant's instance", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE ledgers (id TEXT PRIMARY KEY, version INTEGER NOT NULL, state TEXT NOT NULL)`;
        yield* SqlOutbox.createTable();
        yield* run("l-1", new Open({ name: "Petty cash" })).pipe(Tenancy.withTenant("acme"));
        const own = yield* load("l-1").pipe(Tenancy.withTenant("acme"));
        expect(Option.isSome(own)).toBe(true);
        const elsewhere = yield* Effect.flip(load("l-1").pipe(Tenancy.withTenant("globex")));
        expect(elsewhere).toEqual(new CrossTenantAccess({ aggregate: "Ledger", id: "l-1" }));
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            SqlTransaction.layer,
            SqlOutbox.layer(),
            SqlRepository.layer(Ledgers, { table: "ledgers" }),
          ).pipe(Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" }))),
        ),
      ),
    );
  });

  describe("reads", () => {
    it.effect("answer only the current tenant's rows", () =>
      Effect.gen(function* () {
        yield* run("l-1", new Open({ name: "Ours" })).pipe(Tenancy.withTenant("acme"));
        yield* run("l-2", new Open({ name: "Theirs" })).pipe(Tenancy.withTenant("globex"));
        const rows = yield* Read.run(AllLedgers, {}, Query.make()).pipe(Tenancy.withTenant("acme"));
        expect(rows.map((row) => row.name)).toEqual(["Ours"]);
      }).pipe(Effect.provide(withLedgerReads)),
    );

    it.effect("fail closed with no tenant in scope", () =>
      Effect.gen(function* () {
        yield* run("l-1", new Open({ name: "Ours" })).pipe(Tenancy.withTenant("acme"));
        const error = yield* Effect.flip(Read.run(AllLedgers, {}, Query.make()));
        expect(error).toEqual(new CrossTenantAccess({ aggregate: "AllLedgers", id: "" }));
      }).pipe(Effect.provide(withLedgerReads)),
    );

    it("never see another tenant's instance through a filter on the tenant", () => {
      const ledger = Query.fields<{ readonly tenantId: string }>();
      const probe = Query.where(Query.make(), ledger.eq("tenantId", "globex"));
      const rows = Read.evaluate(People, instances, {}, probe, { tenant: "acme" });
      expect(rows).toEqual([]);
    });

    it("hide every tenant-scoped row without a tenant", () => {
      expect(Read.evaluate(People, instances, {}, Query.make())).toEqual([]);
    });

    it("walk relationships only within the tenant", () => {
      const wroteTheirs = Query.where(
        Query.make(),
        Query.exists("posts", post.eq("title", "Theirs")),
      );
      expect(names(Read.evaluate(People, instances, {}, wroteTheirs, { tenant: "acme" }))).toEqual(
        [],
      );
      const wroteNone = Query.where(
        Query.make(),
        Query.not(Query.exists("posts", post.eq("title", "Theirs"))),
      );
      expect(names(Read.evaluate(People, instances, {}, wroteNone, { tenant: "acme" }))).toEqual([
        "Ada",
      ]);
      const wroteOurs = Query.where(Query.make(), Query.exists("posts", post.eq("title", "Ours")));
      expect(names(Read.evaluate(People, instances, {}, wroteOurs, { tenant: "acme" }))).toEqual([
        "Ada",
      ]);
    });

    it("through a type whose extent mixes tenancy, see only the global types", () => {
      const rows = Read.evaluate(Things, instances, {}, Query.make(), { tenant: "acme" });
      expect(rows.map((row) => row.id)).toEqual(["t-1"]);
    });

    it("narrow the query an implementation runs", () => {
      expect(Read.narrow(People, {}, Query.make(), Option.none()).filter).toEqual(Query.or());
    });
  });
});
