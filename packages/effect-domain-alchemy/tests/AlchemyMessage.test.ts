import { it } from "@effect/vitest";
import { Errors } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { AlchemyMessage } from "../src/index.ts";
import { Opened } from "./fixtures/Accounts.ts";

describe("AlchemyMessage.event", () => {
  it("gives one class per schema, with its tag and fields but `_tag`", () => {
    const AlchemyOpened = AlchemyMessage.event(Opened);
    expect(AlchemyMessage.event(Opened)).toBe(AlchemyOpened);
    expect(AlchemyOpened.tag).toBe("Opened");
    expect(Record.keys(AlchemyMessage.fieldsOf(Opened))).toEqual(["owner"]);
  });

  it("takes a tagged struct as well as a tagged class", () => {
    const Closed = Schema.TaggedStruct("Closed", { reason: Schema.String });
    expect(AlchemyMessage.event(Closed).tag).toBe("Closed");
  });

  it("throws DeclarationError for a schema without a literal tag", () => {
    expect(() => AlchemyMessage.event(Schema.Struct({ _tag: Schema.String }))).toThrow(
      Errors.DeclarationError,
    );
  });
});

describe("AlchemyMessage conversions", () => {
  it.effect("round-trips a value through its Alchemy class", () =>
    Effect.gen(function* () {
      const opened = new Opened({ owner: "ada" });
      const alchemy = yield* AlchemyMessage.toAlchemy(Opened)(opened);
      expect(alchemy).toBeInstanceOf(AlchemyMessage.event(Opened));
      const back = yield* AlchemyMessage.toDomain(Opened)(alchemy);
      expect(back).toBeInstanceOf(Opened);
      expect(back).toEqual(opened);
    }),
  );

  it.effect("dies on a value without the schema's fields", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(AlchemyMessage.toDomain(Opened)({ _tag: "Opened" }));
      expect(exit._tag).toBe("Failure");
    }),
  );
});
