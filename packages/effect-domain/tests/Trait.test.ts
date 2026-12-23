import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Correspondence,
  Decision,
  Ontology,
  Relationship,
  Trait,
  Transaction,
  Type,
} from "@thomasfosterau/effect-domain";
import { DeclarationError } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  Album,
  Albums,
  Article,
  Articles,
  LiveAlbum,
  Pressed,
  Publication,
  Publish,
  Published,
  Retitle,
  Withdraw,
} from "./fixtures/Publications.ts";

const withLibrary = Layer.mergeAll(
  Testing.repository(Articles, {
    given: [["a-1", Type.of(Article, { title: "Hello" })]],
  }),
  Testing.repository(Albums, {
    given: [
      ["al-1", Type.of(Album, { artist: "Nina Simone" })],
      ["al-2", Type.of(LiveAlbum, { artist: "Nina Simone", venue: "Town Hall" })],
    ],
  }),
).pipe(Layer.provideMerge(Testing.layer));

describe("Type.make with traits", () => {
  it("gives the including type the trait's fields, and its subtypes the trait", () => {
    expect(Record.keys(Article.fields)).toEqual(["publishedAt", "title"]);
    expect(Article.traits).toEqual([Publication]);
    expect(Record.keys(LiveAlbum.fields)).toEqual(["publishedAt", "artist", "venue"]);
    expect(LiveAlbum.traits).toEqual([Publication]);
  });

  it("lets encodings read a trait field's correspondences as the type's own", () => {
    expect(Correspondence.fields(Article).publishedAt).toEqual([
      Correspondence.equivalent("http://purl.org/dc/terms/issued"),
    ]);
  });

  it("rejects one field from two traits, or from a trait and the type", () => {
    const Dated = Trait.make("Dated", { fields: { publishedAt: Schema.String } });
    expect(() => Type.make("Post", { traits: [Publication, Dated] })).toThrow(
      new DeclarationError({
        type: "Post",
        message: "Post gets publishedAt from the traits Publication and Dated; rename one",
      }),
    );
    expect(() =>
      Type.make("Post", { fields: { publishedAt: Schema.String }, traits: [Publication] }),
    ).toThrow(
      new DeclarationError({
        type: "Post",
        message: "Post declares publishedAt, which its trait Publication also declares",
      }),
    );
  });

  it("rejects a trait field that replaces an inherited one", () => {
    const Dated = Type.make("Dated", { fields: { publishedAt: Schema.String } });
    expect(() => Type.make("Post", { supertypes: [Dated], traits: [Publication] })).toThrow(
      /Post's trait Publication declares publishedAt, which Post inherits with a different schema/,
    );
  });

  it("gives each including type a trait's relationship as its own", () => {
    const Person = Type.make("Person", { fields: { name: Schema.String } });
    const Authored = Trait.make("Authored", { fields: { author: Relationship.one("Person") } });
    const Post = Type.make("Post", { traits: [Authored] });
    const Track = Type.make("Track", { traits: [Authored] });
    const ontology = Ontology.make([Person, Post, Track]);
    expect(ontology.relationships(Post).map(({ constraint }) => constraint)).toEqual([
      "Post.author",
    ]);
    expect(ontology.relationships(Track).map(({ constraint }) => constraint)).toEqual([
      "Track.author",
    ]);
  });

  it("allows a subtype to include a trait its supertype already includes", () => {
    const Remaster = Type.make("Remaster", { supertypes: [Album], traits: [Publication] });
    expect(Remaster.traits).toEqual([Publication]);
    expect(Remaster.fields.publishedAt).toBe(Album.fields.publishedAt);
  });
});

describe("execute a trait's command", () => {
  it.effect("commits it through each including type's own aggregate", () =>
    Effect.gen(function* () {
      const article = yield* Transaction.atomically(
        Aggregate.execute(Articles, "a-1", new Publish({ at: "2026-11-28" })),
      );
      const album = yield* Transaction.atomically(
        Aggregate.execute(Albums, "al-1", new Publish({ at: "2026-11-29" })),
      );
      expect(article.state).toEqual(
        Type.of(Article, { title: "Hello", publishedAt: "2026-11-28" }),
      );
      expect(album.state).toEqual(
        Type.of(Album, { artist: "Nina Simone", publishedAt: "2026-11-29" }),
      );
      const recorded = yield* Testing.recorded;
      expect(recorded.map(({ aggregate, id }) => [aggregate, id])).toEqual([
        ["Article", "a-1"],
        ["Album", "al-1"],
      ]);
      expect(Albums.events).toEqual([Pressed, Published]);
    }).pipe(Effect.provide(withLibrary)),
  );

  it.effect("keeps the type's own commands beside the trait's", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Aggregate.execute(Articles, "a-1", new Publish({ at: "2026-11-28" })),
      );
      const retitled = yield* Transaction.atomically(
        Aggregate.execute(Articles, "a-1", new Retitle({ title: "Hi" })),
      );
      const withdrawn = yield* Transaction.atomically(
        Aggregate.execute(Articles, "a-1", new Withdraw()),
      );
      expect(retitled.state.fields).toEqual({ title: "Hi", publishedAt: "2026-11-28" });
      expect(withdrawn.state.fields).toEqual({ title: "Hi" });
      expect(withdrawn.version).toBe(3n);
    }).pipe(Effect.provide(withLibrary)),
  );

  it.effect("runs a handler the nearer type declares itself instead", () =>
    Effect.gen(function* () {
      const live = yield* Transaction.atomically(
        Aggregate.execute(Albums, "al-2", new Publish({ at: "2026-11-30" })),
      );
      expect(live.events).toEqual([new Pressed({ at: "2026-11-30" })]);
    }).pipe(Effect.provide(withLibrary)),
  );

  it.effect("prefers the type's own handler over its trait's on the same type", () => {
    const Draft = Type.make("Draft", { traits: [Publication] });
    const drafts = Aggregate.forRoot(Draft, {
      partition: Aggregate.partition(Ontology.make([Draft]), { roots: [Draft] }),
      id: Schema.String,
      events: [],
    }).handles(Publish, () => Effect.succeed(Decision.unchanged));
    return Effect.gen(function* () {
      const kept = yield* Transaction.atomically(
        Aggregate.execute(drafts, "d-1", new Publish({ at: "2026-11-28" })),
      );
      expect(kept.version).toBe(0n);
      expect(kept.state.fields).toEqual({});
    }).pipe(
      Effect.provide(
        Testing.repository(drafts, { given: [["d-1", Type.of(Draft, {})]] }).pipe(
          Layer.provideMerge(Testing.layer),
        ),
      ),
    );
  });

  it.effect("keeps only the trait's fields of the state its handler returns", () => {
    const Clobber = Trait.make("Clobber", {
      fields: { flag: Schema.optionalKey(Schema.Boolean) },
    }).handles(Publish, (instance) =>
      Effect.succeed(
        Decision.accept({ ...instance, fields: { flag: true, title: "overwritten" } }),
      ),
    );
    const Note = Type.make("Note", { fields: { title: Schema.String }, traits: [Clobber] });
    const notes = Aggregate.forRoot(Note, {
      partition: Aggregate.partition(Ontology.make([Note]), { roots: [Note] }),
      id: Schema.String,
      events: [],
    });
    return Effect.gen(function* () {
      const executed = yield* Transaction.atomically(
        Aggregate.execute(notes, "n-1", new Publish({ at: "2026-11-28" })),
      );
      expect(executed.state.fields).toEqual({ title: "Mine", flag: true });
    }).pipe(
      Effect.provide(
        Testing.repository(notes, { given: [["n-1", Type.of(Note, { title: "Mine" })]] }).pipe(
          Layer.provideMerge(Testing.layer),
        ),
      ),
    );
  });

  it.effect("fails CommandNotApplicable for an instance of a type without the trait", () => {
    const Work = Type.make("Work", { fields: { title: Schema.String } });
    const Book = Type.make("Book", { supertypes: [Work], traits: [Publication] });
    const works = Aggregate.forRoot(Work, {
      partition: Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] }),
      id: Schema.String,
      events: [],
    });
    return Effect.gen(function* () {
      const error = yield* Transaction.atomically(
        Aggregate.execute(works, "w-1", new Publish({ at: "2026-11-28" })),
      ).pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "CommandNotApplicable", type: "Work" });
      const book = yield* Transaction.atomically(
        Aggregate.execute(works, "b-1", new Publish({ at: "2026-11-28" })),
      );
      expect(book.state.fields).toEqual({ title: "Emma", publishedAt: "2026-11-28" });
    }).pipe(
      Effect.provide(
        Testing.repository(works, {
          given: [
            ["w-1", Type.of(Work, { title: "Draft" })],
            ["b-1", Type.of(Book, { title: "Emma" })],
          ],
        }).pipe(Layer.provideMerge(Testing.layer)),
      ),
    );
  });
});
