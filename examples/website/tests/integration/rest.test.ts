/** The REST tier: every command and read of the domain through the served JSON:API, stored in PostgreSQL. */
import { layer } from "@effect/vitest";
import { Read } from "@thomasfosterau/effect-domain";
import * as Query from "@thomasfosterau/effect-ext/Query";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { Backlinks, NotesAbout, PublishedPosts, WorkAggregate } from "../../src/Domain.ts";
import { Activity } from "../../src/Model.ts";
import { identifier, Ports, serve, unused, workData } from "./support.ts";

const ids = Array.map((row: { readonly id: string }) => row.id);

describe("the REST tier", () => {
  layer(Ports)((it) => {
    it.effect("takes a draft to a published blog post, at its own address", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const ada = yield* api.person("Ada");
        const engines = yield* api.concept("Engines");
        const article = yield* api.work("articles", "On engines", ada.id);
        expect(article.attributes).toMatchObject({ title: "On engines", status: "draft" });

        const refined = yield* api.post(`/articles/${article.id}/refine`, {
          slug: "on-engines",
        });
        expect(refined.status).toBe(200);

        // One instance, now of the more specific type: the family's address follows it.
        const family = yield* api.get(`/works/${article.id}`);
        expect([family.status, family.location]).toEqual([
          308,
          Option.some(`/blog-postings/${article.id}`),
        ]);

        // BlogPosting's own Publish refuses a post about nothing; an article's would not.
        const untagged = yield* api.post(`/blog-postings/${article.id}/publish`, {});
        expect(untagged.status).toBe(422);
        expect(untagged.text).toContain("on-engines is about nothing yet");

        yield* api.post(`/blog-postings/${article.id}/tag`, { concept: engines.id });
        const published = yield* api.post(`/blog-postings/${article.id}/publish`, {});
        expect(published.status).toBe(200);
        expect((yield* api.one(`/blog-postings/${article.id}`)).attributes).toMatchObject({
          slug: "on-engines",
          status: "published",
        });
      }),
    );

    it.effect("edits only the fields a request gives", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const ada = yield* api.person("Ada");
        const note = yield* api.work("notes", "Looms", ada.id);
        const edited = yield* api.patch(`/notes/${note.id}`, {
          data: { type: "notes", id: note.id, attributes: { title: "Looms II" } },
        });
        expect(edited.status).toBe(200);
        expect((yield* api.one(`/notes/${note.id}`)).attributes).toMatchObject({
          title: "Looms II",
          body: "Looms, at length.",
        });
      }),
    );

    it.effect("feeds the model's views in the write's own transaction", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const activity = yield* Activity;
        const ada = yield* api.person("Ada");
        const engines = yield* api.concept("Engines");
        const note = yield* api.work("notes", "Looms", ada.id);
        const titled = (title: string) => ({ type: "notes", id: note.id, attributes: { title } });
        yield* api.patch(`/notes/${note.id}`, { data: titled("Looms II") });
        yield* api.post(`/notes/${note.id}/tag`, { concept: engines.id });
        yield* api.post(`/notes/${note.id}/publish`, {});

        const failed = yield* api.post("/operations", {
          "atomic:operations": [
            { op: "update", data: titled("Rolled back") },
            { op: "add", data: workData("notes", "Orphan", yield* unused) },
          ],
        });
        expect(failed.status).toBe(422);
        expect(yield* activity.get(WorkAggregate.ref(note.id))).toEqual(
          Option.some({ edits: 2, isPublished: true }),
        );
      }),
    );

    it.effect("refuses an author that doesn't exist, by its foreign key", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const answer = yield* api.post("/articles", {
          data: workData("articles", "Orphan", yield* unused),
        });
        expect(answer.status).toBe(422);
        expect(answer.text).toContain("CreativeWork.author names a target that is not a Person");
      }),
    );

    it.effect("commits an atomic request whole, or not at all", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const ada = yield* api.person("Ada");
        const add = (title: string, author: string) => ({
          op: "add",
          data: workData("notes", title, author),
        });
        const failed = yield* api.post("/operations", {
          "atomic:operations": [add("Kept back", ada.id), add("Orphan", yield* unused)],
        });
        expect(failed.status).toBe(422);
        expect(yield* api.many(`/people/${ada.id}/works`)).toEqual([]);

        const committed = yield* api.post("/operations", {
          "atomic:operations": [add("First", ada.id), add("Second", ada.id)],
        });
        expect(committed.status).toBe(200);
        const works = yield* api.many(`/people/${ada.id}/works?sort=title`);
        expect(works.map((work) => [work.type, work.attributes?.["title"]])).toEqual([
          ["notes", "First"],
          ["notes", "Second"],
        ]);
      }),
    );

    it.effect("answers the domain's reads from SQL", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const ada = yield* api.person("Ada");
        const engines = yield* api.concept("Engines");
        const looms = yield* api.concept("Looms");
        const post = yield* api.work("articles", "Post", ada.id, [engines.id]);
        yield* api.post(`/articles/${post.id}/refine`, { slug: "post" });
        const unpublished = yield* api.work("articles", "Unpublished", ada.id, [engines.id]);
        yield* api.post(`/articles/${unpublished.id}/refine`, { slug: "unpublished" });
        const note = yield* api.work("notes", "Note", ada.id, [looms.id, engines.id]);
        yield* api.work("notes", "Elsewhere", ada.id, [looms.id]);
        yield* api.post(`/blog-postings/${post.id}/publish`, {});
        yield* api.cite(identifier(note), { type: "blog-postings", id: post.id });

        const posts = ids(yield* Read.run(PublishedPosts, {}, Query.make()));
        expect(posts).toContain(post.id);
        expect(posts).not.toContain(unpublished.id);
        expect(ids(yield* Read.run(NotesAbout, { concept: engines.id }, Query.make()))).toEqual([
          note.id,
        ]);
        expect(ids(yield* Read.run(Backlinks, { work: post.id }, Query.make()))).toEqual([note.id]);
      }),
    );
  });
});
