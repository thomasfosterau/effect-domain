import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Aggregate, Stamp, Tenancy, Transaction } from "@thomasfosterau/effect-domain";
import { CrossTenantAccess } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Backdate, Ledger, Ledgers, Open, Rename, Savings } from "./fixtures/Ledgers.ts";

const withLedgers = Testing.repository(Ledgers).pipe(Layer.provideMerge(Testing.layer));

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
});
