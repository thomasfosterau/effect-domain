import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Edtf from "@thomasfosterau/effect-ext/Edtf";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Identifiers,
  Matches,
  Ontology,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import { ConstraintViolated, IdentifierTaken } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";

const Agent = Type.make("Agent", {
  fields: { name: Schema.String },
  traits: [Identifiers.trait, Matches.trait],
});
const Person = Type.make("Person", { supertypes: [Agent] });
const Agents = Identifiers.rejectTaken(
  Aggregate.forRoot(Agent, {
    partition: Aggregate.partition(Ontology.make([Agent, Person]), { roots: [Agent] }),
    id: Schema.String,
    events: [],
  }),
);

const person = (name: string) => Type.of(Person, { name, identifiers: [], matches: [] });
const orcid = { scheme: "orcid", value: "0000-0002-1825-0097", validPeriod: Option.none() };
const withPeople = Testing.repository(Agents, {
  given: [
    ["a-1", person("Ada")],
    ["a-2", person("Charles")],
  ],
}).pipe(Layer.provideMerge(Testing.layer));

const run = (id: string, command: Aggregate.CommandOf<typeof Agents>) =>
  Transaction.atomically(Aggregate.execute(Agents, id, command));

describe("Identifiers.trait", () => {
  it("gives subtypes the identifiers field and its commands' events", () => {
    expect(Person.traits).toEqual([Identifiers.trait, Matches.trait]);
    expect(Agents.events).toEqual(
      expect.arrayContaining([Identifiers.IdentifierAdded, Matches.MatchAdded]),
    );
  });

  it.effect("adds, replaces the period of, and removes an identifier", () =>
    Effect.gen(function* () {
      const added = yield* run("a-1", new Identifiers.AddIdentifier(orcid));
      expect(added.state.fields.identifiers).toEqual([orcid]);
      const again = yield* run("a-1", new Identifiers.AddIdentifier(orcid));
      expect(again.version).toBe(1n);

      const validPeriod = Option.some(yield* Schema.decodeEffect(Edtf.Period)("2010/.."));
      const dated = yield* run("a-1", new Identifiers.AddIdentifier({ ...orcid, validPeriod }));
      expect(dated.state.fields.identifiers).toEqual([{ ...orcid, validPeriod }]);

      const removed = yield* run(
        "a-1",
        new Identifiers.RemoveIdentifier({ scheme: "orcid", value: orcid.value }),
      );
      expect(removed.state.fields.identifiers).toEqual([]);
      expect(removed.events).toEqual([
        new Identifiers.IdentifierRemoved({ scheme: "orcid", value: orcid.value }),
      ]);
    }).pipe(Effect.provide(withPeople)),
  );

  it("declares IdentifierTaken for the backend's scheme-and-value constraint", () => {
    const reject = Agents.constraints[Identifiers.constraint];
    expect(reject).toBeDefined();
    const violation = new ConstraintViolated({
      aggregate: "Agent",
      id: "a-2",
      constraint: Identifiers.constraint,
      table: Option.none(),
      detail: Option.some("Key (scheme, value)=(orcid, 0000-0002-1825-0097) already exists."),
    });
    expect(reject?.(violation, { id: "a-2", state: person("Charles") })).toEqual(
      new IdentifierTaken({ aggregate: "Agent", id: "a-2", detail: violation.detail }),
    );
  });

  it("formats an identifier's IRI only when its scheme has a formatter", () => {
    const formatters = { orcid: "https://orcid.org/$1", isni: "https://isni.org/isni/$1" };
    expect(Identifiers.iri(Identifiers.Identifier.make(orcid), formatters)).toEqual(
      Option.some("https://orcid.org/0000-0002-1825-0097"),
    );
    expect(
      Identifiers.iri(Identifiers.Identifier.make({ ...orcid, scheme: "viaf" }), formatters),
    ).toEqual(Option.none());
  });
});

describe("Matches.trait", () => {
  const q90 = "http://www.wikidata.org/entity/Q90";

  it.effect("keeps one match per IRI and removes it", () =>
    Effect.gen(function* () {
      yield* run(
        "a-1",
        new Matches.AddMatch({ iri: q90, strength: "close", certainty: Option.none() }),
      );
      const exact = yield* run(
        "a-1",
        new Matches.AddMatch({ iri: q90, strength: "exact", certainty: Option.some("probable") }),
      );
      expect(exact.state.fields.matches).toEqual([
        { iri: q90, strength: "exact", certainty: Option.some("probable") },
      ]);
      expect(Matches.exact(exact.state.fields.matches)).toEqual([q90]);
      const same = yield* run(
        "a-1",
        new Matches.AddMatch({ iri: q90, strength: "exact", certainty: Option.some("probable") }),
      );
      expect(same.version).toBe(2n);
      const removed = yield* run("a-1", new Matches.RemoveMatch({ iri: q90 }));
      expect(removed.state.fields.matches).toEqual([]);
      const gone = yield* run("a-1", new Matches.RemoveMatch({ iri: q90 }));
      expect(gone.version).toBe(3n);
    }).pipe(Effect.provide(withPeople)),
  );
});
