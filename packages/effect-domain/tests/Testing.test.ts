import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain";
import { StoredStateInvalid } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import { Note, Retag } from "./fixtures/SqlCounter.ts";

const loadNote = (id: string) =>
  Transaction.atomically(Note.Repository.use((repository) => repository.load(id)));

const notes = (givenStored: ReadonlyArray<readonly [string, Schema.Json]>) =>
  Testing.repository(Note, { givenStored }).pipe(Layer.provideMerge(Testing.layer));

class SetGauge extends Schema.TaggedClass<SetGauge, { readonly brand: unique symbol }>()(
  "SetGauge",
  { n: Schema.Finite },
) {}

/** Writes any number, but reads back only integers: a state that doesn't round-trip. */
const Gauge = Aggregate.make("Gauge", {
  id: Schema.String,
  state: Schema.Struct({ n: Schema.Finite }),
  stored: Schema.Struct({ n: Schema.Int }),
  events: [],
}).creates(SetGauge, ({ n: count }) => Effect.succeed(Decision.accept({ n: count }, [])));

describe("Testing.repository", () => {
  it.effect("upgrades an older stored shape on load", () =>
    Effect.gen(function* () {
      expect(yield* loadNote("n-1")).toEqual(
        Option.some({ state: { tags: ["old"], at: 0n }, version: 0n }),
      );
      const executed = yield* Transaction.atomically(
        Aggregate.execute(Note, "n-1", new Retag({ tags: ["new"] })),
      );
      expect(executed.state).toEqual({ tags: ["new"], at: 0n });
    }).pipe(Effect.provide(notes([["n-1", { tags: ["old"] }]]))),
  );

  it.effect("fails StoredStateInvalid for a stored instance that no longer decodes", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(loadNote("n-2"));
      expect(failure).toBeInstanceOf(StoredStateInvalid);
      expect(failure).toMatchObject({ aggregate: "Note", id: "n-2" });
      const executed = yield* Effect.flip(
        Transaction.atomically(Aggregate.execute(Note, "n-2", new Retag({ tags: ["new"] }))),
      );
      expect(executed._tag).toBe("StoredStateInvalid");
    }).pipe(Effect.provide(notes([["n-2", { tags: 3 }]]))),
  );

  it.effect("stores the encoded state, so one that doesn't round-trip fails on load", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(Aggregate.execute(Gauge, "g-1", new SetGauge({ n: 1.5 })));
      const failure = yield* Effect.flip(
        Transaction.atomically(Gauge.Repository.use((repository) => repository.load("g-1"))),
      );
      expect(failure._tag).toBe("StoredStateInvalid");
    }).pipe(Effect.provide(Testing.repository(Gauge).pipe(Layer.provideMerge(Testing.layer)))),
  );
});
