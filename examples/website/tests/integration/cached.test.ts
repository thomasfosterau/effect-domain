/** The cached tier: the typed client revalidates what it holds, and a write makes it fetch again. */
import { layer } from "@effect/vitest";
import { Client } from "@thomasfosterau/effect-jsonapi";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";
import { describe, expect } from "vite-plus/test";
import { Api, ArticleResource } from "../../src/Api.ts";
import { Ports, serve } from "./support.ts";

describe("the cached tier", () => {
  layer(Ports)((it) => {
    it.effect("replays an unchanged article from a 304, and refetches a published one", () =>
      Effect.gen(function* () {
        const api = yield* serve();
        const client = yield* Client.make(Api, {
          baseUrl: "http://localhost",
          conditional: true,
        }).pipe(Effect.provideService(HttpClient.HttpClient, api.http));
        const ada = yield* api.person("Ada");
        const article = yield* api.work("articles", "On engines", ada.id);
        const read = client.articles.get({
          params: { id: ArticleResource.Id.make(article.id) },
          query: {},
        });

        const fetched = yield* read;
        const replayed = yield* read;
        yield* api.post(`/articles/${article.id}/publish`, {});
        const refetched = yield* read;

        expect(replayed).toEqual(fetched);
        expect(refetched.data.attributes.status).toBe("published");
        expect(
          api.exchanges
            .filter(({ method, path }) => method === "GET" && path === `/articles/${article.id}`)
            .map(({ status }) => status),
        ).toEqual([200, 304, 200]);
      }),
    );
  });
});
