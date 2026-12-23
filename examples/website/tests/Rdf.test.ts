/** The published vocabulary, and instances through Turtle and back. */
import { it } from "@effect/vitest";
import { Type } from "@thomasfosterau/effect-domain";
import { Dataset, Term } from "@thomasfosterau/effect-rdf";
import { Turtle } from "@thomasfosterau/effect-rdf/turtle";
import { owl, rdf, rdfs } from "@thomasfosterau/effect-rdf/Vocab";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { BlogPosting, Citation, Concept } from "../src/Domain.ts";
import { encoding, vocabulary } from "../src/Rdf.ts";

const node = Term.namedNode;
const schemaOrg = (term: string) => node(`https://schema.org/${term}`);
const post = Type.of(BlogPosting, {
  title: "On engines",
  body: "Engines, at length.",
  status: "published",
  publishedAt: Option.some(1_700_000_000_000),
  author: "ada",
  about: ["engines"],
  slug: "on-engines",
});

describe("the website as linked data", () => {
  it("publishes its types against Schema.org and SKOS", () => {
    expect(
      Array.every(
        [
          Term.quad(encoding.classOf(BlogPosting), owl.equivalentClass, schemaOrg("BlogPosting")),
          Term.quad(
            encoding.classOf(Concept),
            owl.equivalentClass,
            node("http://www.w3.org/2004/02/skos/core#Concept"),
          ),
          Term.quad(
            encoding.classOf(BlogPosting),
            rdfs.subClassOf,
            node("https://example.org/ns#Article"),
          ),
        ],
        (quad) => Dataset.has(vocabulary, quad),
      ),
    ).toBe(true);
  });

  it.effect("describes a post to a Schema.org consumer, and reads it back whole", () =>
    Effect.gen(function* () {
      const quads = [
        ...(yield* encoding.encode("w-1", post)),
        ...(yield* encoding.encode("c-1", Type.of(Citation, { citing: "w-2", cited: "w-1" }))),
      ];
      const { dataset } = yield* Turtle.parse(yield* Turtle.serialize(Dataset.fromIterable(quads)));
      expect(
        Dataset.has(
          dataset,
          Term.quad(encoding.subject("w-1"), rdf.type, schemaOrg("BlogPosting")),
        ),
      ).toBe(true);

      const { instances, rest } = yield* encoding.importAll(dataset);
      expect(rest.size).toBe(0);
      expect(Array.map(instances, ({ id, instance }) => [id, instance.type])).toEqual([
        ["c-1", "Citation"],
        ["w-1", "BlogPosting"],
      ]);
      expect(instances[1]?.instance.fields).toEqual(post.fields);
    }),
  );
});
