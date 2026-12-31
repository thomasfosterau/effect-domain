import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Query from "@thomasfosterau/effect-ext/Query";
import { FieldRole, Locale, Ontology, Read, Type } from "@thomasfosterau/effect-domain";

const Note = Type.make("Note", {
  fields: { title: FieldRole.translatable(Schema.String), words: Schema.Finite },
});
const Memo = Type.make("Memo", { supertypes: [Note], fields: { urgent: Schema.Boolean } });

const tag = (value: string) => Locale.Tag.make(value);
const en = tag("en");
const fr = tag("fr");
const de = tag("de");

const tea = Type.of(Note, { title: "Tea", words: 3 });

/** `tea` written in English, then translated into French by a person. */
const translate = Effect.fn("translate")(function* () {
  const english = yield* Locale.patch(Note, tea, en, {});
  return yield* Locale.patch(Note, english, fr, { title: "Thé" }, { from: en, method: "human" });
});

describe("Locale.patch", () => {
  it.effect("makes the first locale written the base, in the declared fields", () =>
    Effect.gen(function* () {
      const note = yield* Locale.patch(Note, tea, en, { title: "Green tea" });
      expect(note.fields).toEqual({ title: "Green tea", words: 3 });
      expect(note.localisation).toEqual({ base: "en", revision: 0, facets: {} });
    }),
  );

  it.effect("writes another locale to its facet, with its lineage", () =>
    Effect.gen(function* () {
      const note = yield* translate();
      expect(note.fields.title).toBe("Tea");
      expect(Locale.locales(note)).toEqual(["en", "fr"]);
      expect(note.localisation?.facets[fr]).toEqual({
        fields: { title: "Thé" },
        revision: 0,
        lineage: Option.some({ source: "en", sourceRevision: 0, method: "human" }),
      });
    }),
  );

  it.effect("keeps a facet's lineage when it is edited without one", () =>
    Effect.gen(function* () {
      const note = yield* Effect.flatMap(translate(), (node) =>
        Locale.patch(Note, node, fr, { title: "Thé vert" }),
      );
      expect(note.localisation?.facets[fr]?.revision).toBe(1);
      expect(Option.isSome(note.localisation?.facets[fr]?.lineage ?? Option.none())).toBe(true);
    }),
  );

  it.effect("fails UnknownLocale when the source isn't carried", () =>
    Effect.gen(function* () {
      const english = yield* Locale.patch(Note, tea, en, {});
      const error = yield* Locale.patch(
        Note,
        english,
        fr,
        { title: "Thé" },
        { from: de, method: "machine" },
      ).pipe(Effect.flip);
      expect(error._tag).toBe("UnknownLocale");
      expect(error.locale).toBe("de");
    }),
  );
});

describe("Locale.stale", () => {
  it.effect("reports a translation whose source was written since", () =>
    Effect.gen(function* () {
      const fresh = yield* translate();
      expect(Locale.stale(fresh)).toEqual([]);
      const edited = yield* Locale.patch(Note, fresh, en, { title: "Black tea" });
      expect(Locale.stale(edited)).toEqual([
        { locale: "fr", source: "en", sourceRevision: 0, currentRevision: 1 },
      ]);
      expect(Locale.isStale(edited, fr)).toBe(true);
      const retranslated = yield* Locale.patch(
        Note,
        edited,
        fr,
        { title: "Thé noir" },
        { from: en, method: "machine" },
      );
      expect(Locale.isStale(retranslated, fr)).toBe(false);
    }),
  );
});

describe("Locale.resolve", () => {
  it.effect("serves the first preference carried, by prefix, else the base", () =>
    Effect.gen(function* () {
      const note = yield* translate();
      expect(Locale.resolve(note, ["fr-CA", "en"])).toEqual({
        locale: Option.some("fr"),
        fields: { title: "Thé", words: 3 },
      });
      expect(Locale.resolve(note, ["ja"]).locale).toEqual(Option.some("en"));
      expect(Locale.resolve(tea, ["fr"])).toEqual({ locale: Option.none(), fields: tea.fields });
    }),
  );
});

describe("instances with locales", () => {
  it.effect("round-trip through the instance schema's JSON codec", () =>
    Effect.gen(function* () {
      const note = yield* translate();
      const codec = Schema.toCodecJson(Note.instance);
      const json = yield* Schema.encodeEffect(codec)(note);
      expect(yield* Schema.decodeEffect(codec)(json)).toEqual(note);
    }),
  );

  it.effect("reject a facet value of the wrong schema", () =>
    Effect.gen(function* () {
      const note = yield* translate();
      const bad = {
        ...note,
        localisation: {
          ...note.localisation,
          facets: { fr: { fields: { title: 7 }, revision: 0, lineage: Option.none() } },
        },
      };
      const exit = yield* Effect.exit(Schema.decodeUnknownEffect(Note.instance)(bad));
      expect(exit._tag).toBe("Failure");
    }),
  );

  it.effect("keep their locales through refinement", () =>
    Effect.gen(function* () {
      const note = yield* translate();
      const memo = yield* Type.refine(note, Memo, { urgent: true });
      expect(memo.localisation).toEqual(note.localisation);
    }),
  );
});

describe("reads of a type with translatable fields", () => {
  const ontology = Ontology.make([Note, Memo]);
  const Notes = Read.make("Notes", { ontology, type: Note });

  it.effect("carry the served locale", () =>
    Effect.gen(function* () {
      const note = yield* translate();
      const rows = Read.evaluate(
        Notes,
        [
          { id: "n-1", instance: note },
          { id: "n-2", instance: Type.of(Note, { title: "Cake", words: 1 }) },
        ],
        {},
        Query.make(),
        { locales: ["fr"] },
      );
      expect(rows).toEqual([
        { id: "n-1", type: "Note", title: "Thé", words: 3, locale: Option.some("fr") },
        { id: "n-2", type: "Note", title: "Cake", words: 1, locale: Option.none() },
      ]);
    }),
  );

  it("reserve locale for the served locale", () => {
    expect(() =>
      Read.make("Clash", {
        ontology,
        type: Note,
        computed: (field) => ({ locale: field(Schema.String, () => "x") }),
      }),
    ).toThrow(/locale/);
  });
});
