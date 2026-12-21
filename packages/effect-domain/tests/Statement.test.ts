import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Correspondence,
  Ontology,
  Relationship,
  Statement,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";

const Person = Type.make("Person", { fields: { name: Schema.String } });
const Claim = Type.make("Claim", {
  fields: { subject: Relationship.one("Person") },
  traits: [Statement.trait],
});
const Employment = Type.make("Employment", {
  supertypes: [Claim],
  fields: { employer: Schema.String },
});
const ontology = Ontology.make([Person, Claim, Employment]);
const Claims = Aggregate.forRoot(Claim, {
  partition: Aggregate.partition(ontology, { roots: [Person, Claim] }),
  id: Schema.String,
  events: [],
});

const employment = Type.of(Employment, {
  subject: "p-1",
  employer: "Bletchley Park",
  rank: "normal",
  certainty: Option.none(),
  validPeriod: Option.none(),
});

describe("Statement.trait", () => {
  it("gives the including type and its subtypes the statement fields", () => {
    expect(Employment.traits).toEqual([Statement.trait]);
    expect(R.keys(Employment.fields)).toEqual(
      expect.arrayContaining(["rank", "certainty", "validPeriod", "subject", "employer"]),
    );
    expect(Claims.events).toEqual([Statement.RankChanged]);
  });

  it("decodes a missing rank as normal, and an EDTF valid period", () => {
    const decoded = Schema.decodeSync(Employment.schema)({
      subject: "p-1",
      employer: "Bletchley Park",
      validPeriod: "1939-09/1945",
    });
    expect(decoded.rank).toBe("normal");
    expect(decoded.certainty).toEqual(Option.none());
    expect(Option.map(decoded.validPeriod, (period) => Edtf.format(period))).toEqual(
      Option.some("1939-09/1945"),
    );
  });

  it("lets encodings read the rank's correspondence as the type's own", () => {
    expect(Correspondence.fields(Employment).rank).toEqual([
      Correspondence.equivalent("http://wikiba.se/ontology#rank"),
    ]);
  });

  it.effect("changes the rank through the including type's aggregate", () =>
    Effect.gen(function* () {
      const preferred = yield* Transaction.atomically(
        Aggregate.execute(Claims, "s-1", new Statement.SetRank({ rank: "preferred" })),
      );
      expect(preferred.state.fields.rank).toBe("preferred");
      expect(preferred.events).toEqual([
        new Statement.RankChanged({ from: "normal", to: "preferred" }),
      ]);
      const again = yield* Transaction.atomically(
        Aggregate.execute(Claims, "s-1", new Statement.SetRank({ rank: "preferred" })),
      );
      expect(again.version).toBe(1n);
      expect(again.events).toEqual([]);
    }).pipe(
      Effect.provide(
        Testing.repository(Claims, { given: [["s-1", employment]] }).pipe(
          Layer.provideMerge(Testing.layer),
        ),
      ),
    ),
  );
});

describe("Statement.best", () => {
  const s = (value: string, rank: Statement.Rank) => ({ value, rank });

  it("takes every preferred statement when there is one", () => {
    expect(
      Statement.best([
        s("a", "normal"),
        s("b", "preferred"),
        s("c", "preferred"),
        s("d", "deprecated"),
      ]),
    ).toEqual([s("b", "preferred"), s("c", "preferred")]);
  });

  it("falls back to every normal statement, never a deprecated one", () => {
    expect(Statement.best([s("a", "deprecated"), s("b", "normal"), s("c", "normal")])).toEqual([
      s("b", "normal"),
      s("c", "normal"),
    ]);
  });

  it("returns nothing when every statement is deprecated", () => {
    expect(Statement.best([s("a", "deprecated")])).toEqual([]);
    expect(Statement.best([])).toEqual([]);
  });
});
