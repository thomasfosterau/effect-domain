import { describe, expect } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Ontology, Type } from "@thomasfosterau/effect-domain";
import { Agent, Agents, Author, Organization, Person } from "./fixtures/Agents.ts";

const names = (types: ReadonlyArray<Type.Any>) => types.map((type) => type.name);

describe("Ontology", () => {
  it("lists a type's extent: itself and every subtype", () => {
    expect(names(Agents.extent(Agent))).toEqual([
      "Agent",
      "Person",
      "Organization",
      "Author",
      "SoleTrader",
    ]);
    expect(names(Agents.extent(Person))).toEqual(["Person", "Author", "SoleTrader"]);
    expect(names(Agents.extent(Organization))).toEqual(["Organization", "SoleTrader"]);
    expect(names(Agents.extent(Author))).toEqual(["Author"]);
  });

  it("decodes an instance of any type in the extent, and nothing outside it", () => {
    const decode = Schema.decodeUnknownSync(Agents.instance(Person));
    const author = decode({
      type: "Author",
      fields: { name: "Ada", pseudonym: "A. A. L." },
      statements: [],
    });
    expect(author.type).toBe("Author");
    expect(() =>
      decode({ type: "Organization", fields: { name: "Acme" }, statements: [] }),
    ).toThrow(/"type": "Person"/);
    expect(() => decode({ type: "Author", fields: { name: "Ada" }, statements: [] })).toThrow(
      /pseudonym/,
    );
  });

  it("tells whether an instance is in a type's extent", () => {
    const author = Type.of(Author, { name: "Ada", pseudonym: "A. A. L." });
    expect(Agents.isIn(Person)(author)).toBe(true);
    expect(Agents.isIn(Organization)(author)).toBe(false);
  });

  it("finds a type by name", () => {
    expect(Agents.get("Author")).toEqual(Option.some(Author));
    expect(Agents.get("Place")).toEqual(Option.none());
  });

  it("rejects two distinct types with one name", () => {
    expect(() => Ontology.make([Agent, Type.make("Agent")])).toThrow(
      /two distinct types are named Agent/,
    );
  });

  it("rejects a type whose supertype is not listed", () => {
    expect(() => Ontology.make([Agent, Author])).toThrow(/supertype Person is not in the ontology/);
  });
});
