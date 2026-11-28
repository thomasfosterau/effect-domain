import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { Aggregate, Audit, FieldRole, Tenancy, Transaction } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Backdate, Ledger, Ledgers, Open, Rename } from "./fixtures/Ledgers.ts";

const withLedgers = Testing.repository(Ledgers).pipe(Layer.provideMerge(Testing.layer));

const run = (id: string, command: Aggregate.CommandOf<typeof Ledgers>) =>
  Transaction.atomically(Aggregate.execute(Ledgers, id, command)).pipe(Tenancy.withTenant("acme"));

const at = (millis: number) => DateTime.makeUnsafe(millis);

describe("Audit", () => {
  it("makes every audit stamp kernel-managed", () => {
    expect(FieldRole.fieldsWith(Ledger, "managed")).toEqual([
      "tenantId",
      "createdAt",
      "createdBy",
      "updatedAt",
      "updatedBy",
      "archivedAt",
    ]);
  });

  it.effect("stamps the creation and the change from the clock and the actor", () =>
    Effect.gen(function* () {
      const opened = yield* run("l-1", new Open({ name: "Petty cash" })).pipe(
        Audit.withActor("ada"),
      );
      expect(opened.state.fields).toMatchObject({
        createdAt: at(0),
        createdBy: Option.some("ada"),
        updatedAt: at(0),
        updatedBy: Option.some("ada"),
      });
      yield* TestClock.adjust("1 hour");
      const renamed = yield* run("l-1", new Rename({ name: "Float" })).pipe(
        Audit.withActor("grace"),
      );
      expect(renamed.state.fields).toMatchObject({
        createdAt: at(0),
        createdBy: Option.some("ada"),
        updatedAt: at(3_600_000),
        updatedBy: Option.some("grace"),
      });
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("stamps no actor when none is in scope", () =>
    Effect.gen(function* () {
      const opened = yield* run("l-1", new Open({ name: "Petty cash" }));
      expect(opened.state.fields.createdBy).toEqual(Option.none());
      expect(opened.state.fields.updatedBy).toEqual(Option.none());
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("replaces whatever a handler put in a stamp", () =>
    Effect.gen(function* () {
      yield* run("l-1", new Open({ name: "Petty cash" })).pipe(Audit.withActor("ada"));
      const backdated = yield* run("l-1", new Backdate()).pipe(Audit.withActor("grace"));
      expect(backdated.state.fields.createdBy).toEqual(Option.some("ada"));
    }).pipe(Effect.provide(withLedgers)),
  );
});
