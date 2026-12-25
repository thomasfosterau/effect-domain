/** The synced tier: commands decided offline on a client, then again on the server. */
import { it } from "@effect/vitest";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";
import {
  AddConcept,
  AddPerson,
  Citations,
  Cite,
  Concepts,
  Draft,
  Edit,
  People,
  Publish,
  RefineToBlogPosting,
  Tag,
  Works,
} from "../src/Domain.ts";
import * as Sync from "../src/Sync.ts";

const Services = Layer.mergeAll(
  Testing.repository(People),
  Testing.repository(Concepts),
  Testing.repository(Works),
  Testing.repository(Citations),
).pipe(Layer.provideMerge(Testing.layer));

const { citations, concepts, people, works } = Sync;
const draft = (type: "Article" | "Note", title: string, about: ReadonlyArray<string> = []) =>
  new Draft({ type, title, body: title, author: "ada", about });

const world = Effect.fn("world")(function* () {
  const { client } = yield* Sync.make(yield* Layer.build(Services));
  const writer = yield* client("writer");
  const issue = Effect.fnUntraced(function* (
    ...mutations: ReadonlyArray<{ readonly name: string; readonly args: unknown }>
  ) {
    yield* Effect.forEach(mutations, ({ args, name }) => writer.mutate(name, args), {
      concurrency: 1,
      discard: true,
    });
  });
  /** A fresh client's rows of one named read. */
  const reads = Effect.fnUntraced(function* (name: string, params: Record<string, string> = {}) {
    const reader = yield* client(`reader-${name}`);
    yield* reader.subscribeQuery(name, params);
    yield* reader.pull;
    return yield* reader.queryNamed(name, params);
  });
  yield* issue(
    people.issue("ada", new AddPerson({ name: "Ada" })),
    concepts.issue("engines", new AddConcept({ label: "Engines" })),
    concepts.issue("looms", new AddConcept({ label: "Looms" })),
  );

  return { writer, issue, reads };
});

const ids = (rows: ReadonlyArray<{ readonly id: string }>) => Array.map(rows, ({ id }) => id);

describe("the synced tier", () => {
  it.effect("shows a command at once, and syncs what the server decided", () =>
    Effect.gen(function* () {
      const { issue, reads, writer } = yield* world();
      yield* issue(
        works.issue("w-1", draft("Article", "On engines", ["engines"])),
        works.issue("w-1", new RefineToBlogPosting({ slug: "on-engines" })),
        works.issue("w-1", new Publish()),
      );
      expect(ids(yield* writer.queryNamed("PublishedPosts", {}))).toEqual(["w-1"]);
      yield* writer.push;
      expect(ids(yield* reads("PublishedPosts"))).toEqual(["w-1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("holds a blog post back until it is about something, then publishes it", () =>
    Effect.gen(function* () {
      const { issue, reads, writer } = yield* world();
      yield* issue(
        works.issue("w-1", draft("Article", "On engines")),
        works.issue("w-1", new RefineToBlogPosting({ slug: "on-engines" })),
        works.issue("w-1", new Publish()),
        works.issue("w-1", new Edit({ title: "On engines, again" })),
      );
      yield* writer.push;
      expect(yield* reads("PublishedPosts")).toEqual([]);
      yield* issue(
        works.issue("w-1", new Tag({ concept: "engines" })),
        works.issue("w-1", new Publish()),
      );
      expect(ids(yield* writer.queryNamed("PublishedPosts", {}))).toEqual(["w-1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("syncs the works that cite a work", () =>
    Effect.gen(function* () {
      const { issue, reads, writer } = yield* world();
      yield* issue(
        works.issue("w-1", draft("Article", "On engines")),
        works.issue("w-2", draft("Note", "Read this")),
        works.issue("w-3", draft("Note", "Unrelated")),
        citations.issue("c-1", new Cite({ citing: "w-2", cited: "w-1" })),
      );
      yield* writer.push;
      expect(ids(yield* reads("Backlinks", { work: "w-1" }))).toEqual(["w-2"]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers NotesAbout from the synced notes and concepts", () =>
    Effect.gen(function* () {
      const { issue, reads, writer } = yield* world();
      yield* issue(
        works.issue("w-1", draft("Note", "Both", ["looms", "engines"])),
        works.issue("w-2", draft("Note", "Looms", ["looms"])),
        works.issue("w-3", draft("Article", "Not a note", ["engines"])),
      );
      yield* writer.push;
      const rows = [...(yield* reads("AllNotes")), ...(yield* reads("AllConcepts"))];
      expect(ids(yield* Sync.notesAbout(rows, "engines"))).toEqual(["w-1"]);
    }).pipe(Effect.scoped),
  );
});
