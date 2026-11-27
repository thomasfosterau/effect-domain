import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { OpenStatement } from "@thomasfosterau/effect-domain";

describe("OpenStatement", () => {
  const p569 = "http://www.wikidata.org/prop/direct/P569";
  const born = OpenStatement.make(
    p569,
    OpenStatement.literal("1815-12-10", { datatype: "http://www.w3.org/2001/XMLSchema#date" }),
  );
  const human = OpenStatement.make(
    OpenStatement.rdfType,
    OpenStatement.reference("http://www.wikidata.org/entity/Q5"),
  );

  it("merges without repeating a statement it already holds", () => {
    expect(OpenStatement.merge([born], [born, human, human])).toEqual([born, human]);
  });

  it("lists asserted classes, which may contradict the instance type", () => {
    const place = OpenStatement.make(
      OpenStatement.rdfType,
      OpenStatement.reference("https://schema.org/Place"),
    );
    expect(OpenStatement.assertedClasses([human, born, place, human])).toEqual([
      "http://www.wikidata.org/entity/Q5",
      "https://schema.org/Place",
    ]);
  });

  it("round-trips through its encoding, leaving absent datatypes out", () => {
    const tagged = OpenStatement.make(p569, OpenStatement.literal("Ada", { language: "en" }));
    const encoded = Schema.encodeSync(OpenStatement.Statements)([born, tagged]);
    expect(encoded[1]).toEqual({
      property: p569,
      value: { _tag: "Literal", lexical: "Ada", language: "en" },
    });
    expect(Schema.decodeUnknownSync(OpenStatement.Statements)(encoded)).toEqual([born, tagged]);
  });
});
