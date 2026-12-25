/** Serves the website over PostgreSQL in-process, to an HTTP client that records each exchange. */
import * as PgClient from "@effect/sql-pg/PgClient";
import { Atomic, MEDIA_TYPE } from "@thomasfosterau/effect-jsonapi";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SecureRandom, layerWebCrypto } from "effect/crypto/SecureRandom";
import {
  Headers,
  HttpClient,
  HttpClientRequest,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { database, DomainLive } from "../../src/Database.ts";
import { ApiLive } from "../../src/Server.ts";

/** A client of the run's database. */
export const DatabaseClient = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL_TEST"),
});

/** effect-domain's ports over the run's database, and what the server needs beside them. */
export const Ports = DomainLive.pipe(
  Layer.provideMerge(database.layer),
  Layer.provideMerge(DatabaseClient),
  Layer.merge(layerWebCrypto),
);

const Json = Schema.fromJsonString(Schema.Json);
const atomicMediaType = `${MEDIA_TYPE};ext="${Atomic.EXTENSION_URI}"`;

/** A resource object, as far as the assertions read it. */
const ResourceObject = Schema.Struct({
  type: Schema.String,
  id: Schema.String,
  attributes: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
const One = Schema.Struct({ data: ResourceObject });
const Many = Schema.Struct({ data: Schema.Array(ResourceObject) });

interface Exchange {
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

/** The api over the ambient ports. */
export const serve = Effect.fn("serve")(function* () {
  const handler = yield* HttpRouter.toHttpEffect(ApiLive);
  const exchanges: Array<Exchange> = [];
  const ports = yield* Effect.context<Layer.Success<typeof Ports>>();
  const http = HttpClient.make(
    Effect.fnUntraced(function* (request, url) {
      const response = yield* handler.pipe(
        Effect.provideService(
          HttpServerRequest.HttpServerRequest,
          HttpServerRequest.fromClientRequest(request),
        ),
        Effect.provideContext(ports),
        Effect.orDie,
      );
      exchanges.push({ method: request.method, path: url.pathname, status: response.status });

      return HttpServerResponse.toClientResponse(response);
    }, Effect.scoped),
  );

  const send = Effect.fnUntraced(function* (
    method: "GET" | "POST" | "PATCH",
    path: string,
    body: Option.Option<Schema.Json> = Option.none(),
  ) {
    const mediaType = path === "/operations" ? atomicMediaType : MEDIA_TYPE;
    const bare = HttpClientRequest.make(method)(`http://localhost${path}`);
    const request = Option.isSome(body)
      ? HttpClientRequest.bodyText(bare, yield* Schema.encodeEffect(Json)(body.value), mediaType)
      : bare;
    const response = yield* http.execute(
      HttpClientRequest.setHeaders(request, { accept: mediaType }),
    );

    return {
      status: response.status,
      location: Headers.get(response.headers, "location"),
      text: yield* response.text,
    };
  });

  const get = (path: string) => send("GET", path);
  const post = (path: string, body: Schema.Json) => send("POST", path, Option.some(body));
  /** A POST answered with one resource. */
  const make = Effect.fnUntraced(function* (path: string, body: Schema.Json) {
    const answer = yield* post(path, body);

    return (yield* Schema.decodeEffect(Schema.fromJsonString(One))(answer.text)).data;
  });
  return {
    http,
    exchanges,
    get,
    post,
    patch: (path: string, body: Schema.Json) => send("PATCH", path, Option.some(body)),
    /** One resource read. */
    one: (path: string) =>
      Effect.flatMap(get(path), ({ text }) =>
        Effect.map(Schema.decodeEffect(Schema.fromJsonString(One))(text), ({ data }) => data),
      ),
    /** A collection read. */
    many: (path: string) =>
      Effect.flatMap(get(path), ({ text }) =>
        Effect.map(Schema.decodeEffect(Schema.fromJsonString(Many))(text), ({ data }) => data),
      ),
    person: (name: string) => make("/people", { data: { type: "people", attributes: { name } } }),
    concept: (label: string) =>
      make("/concepts", { data: { type: "concepts", attributes: { label } } }),
    work: (
      type: "articles" | "notes",
      title: string,
      author: string,
      about: ReadonlyArray<string> = [],
    ) => make(`/${type}`, { data: workData(type, title, author, about) }),
    cite: (citing: Identifier, cited: Identifier) =>
      make("/citations", {
        data: {
          type: "citations",
          attributes: {},
          relationships: { citing: { data: citing }, cited: { data: cited } },
        },
      }),
  };
});

type Identifier = { readonly type: string; readonly id: string };
export const identifier = ({ id, type }: Identifier): Identifier => ({ type, id });

/** A new article's or note's resource object. */
export const workData = (
  type: "articles" | "notes",
  title: string,
  author: string,
  about: ReadonlyArray<string> = [],
) => ({
  type,
  attributes: { title, body: `${title}, at length.` },
  relationships: {
    author: { data: { type: "people", id: author } },
    about: { data: about.map((id) => ({ type: "concepts", id })) },
  },
});

/** An id nothing has. */
export const unused = SecureRandom.use((random) => random.uuidV7());
