import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import { Aggregate, Archive, Tenancy, Transaction } from "@thomasfosterau/effect-domain";
import { InstanceArchived } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Ledger, Ledgers, Open, Rename } from "./fixtures/Ledgers.ts";

const withLedgers = Testing.repository(Ledgers).pipe(Layer.provideMerge(Testing.layer));

const run = (id: string, command: Aggregate.CommandOf<typeof Ledgers>) =>
  Transaction.atomically(Aggregate.execute(Ledgers, id, command)).pipe(Tenancy.withTenant("acme"));

const tags = Effect.map(Testing.recorded, (entries) =>
  entries.flatMap((entry) => entry.events.map((event) => event._tag)),
);

describe("Archive", () => {
  it.effect("creates an instance active", () =>
    Effect.gen(function* () {
      const opened = yield* run("l-1", new Open({ name: "Petty cash" }));
      expect(opened.state.fields.archivedAt).toEqual(Option.none());
      expect(Archive.isActive(Ledger, opened.state)).toBe(true);
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("archives without deleting, and rejects other commands until restored", () =>
    Effect.gen(function* () {
      yield* run("l-1", new Open({ name: "Petty cash" }));
      yield* TestClock.adjust("1 day");
      const archived = yield* run("l-1", new Archive.Archive());
      expect(archived.state.fields.archivedAt).toEqual(
        Option.some(DateTime.makeUnsafe(86_400_000)),
      );
      expect(Archive.isActive(Ledger, archived.state)).toBe(false);

      const rejected = yield* Effect.flip(run("l-1", new Rename({ name: "Float" })));
      expect(rejected).toEqual(
        new InstanceArchived({ aggregate: "Ledger", id: "l-1", command: "Rename" }),
      );

      const restored = yield* run("l-1", new Archive.Restore());
      expect(restored.state.fields.archivedAt).toEqual(Option.none());
      const renamed = yield* run("l-1", new Rename({ name: "Float" }));
      expect(renamed.version).toBe(3n);
      expect(yield* tags).toEqual(["Opened", "Archived", "Restored", "Renamed"]);
    }).pipe(Effect.provide(withLedgers)),
  );

  it.effect("leaves an archived instance unchanged when archived again", () =>
    Effect.gen(function* () {
      yield* run("l-1", new Open({ name: "Petty cash" }));
      yield* run("l-1", new Archive.Archive());
      const again = yield* run("l-1", new Archive.Archive());
      expect(again.version).toBe(1n);
      expect(again.events).toEqual([]);
      const restoredActive = yield* run("l-2", new Open({ name: "Float" })).pipe(
        Effect.andThen(run("l-2", new Archive.Restore())),
      );
      expect(restoredActive.version).toBe(0n);
    }).pipe(Effect.provide(withLedgers)),
  );
});
