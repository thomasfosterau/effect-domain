import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { runInNewContext } from "node:vm";
import { build } from "vite-plus";

// The kernel runs where `decide` runs offline: bundle a transaction for the browser,
// then run it in a sandbox holding only web-platform globals, so a Node-only
// import or global anywhere in the kernel or `effect` fails here.

class BrowserCheckFailed extends Schema.TaggedError<
  BrowserCheckFailed,
  { readonly brand: unique symbol }
>()("BrowserCheckFailed", { cause: Schema.Defect() }) {}

/** A page's main module that runs a transaction, and the whole root barrel. */
const page = `${import.meta.dirname}/fixtures/browser.ts`;
const offline = `${import.meta.dirname}/fixtures/offline.ts`;
const barrel = `${import.meta.dirname}/../src/index.ts`;

/** The web-platform globals a page has and the sandbox lends; never `process`, `Buffer` or `require`. */
const webGlobals = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  structuredClone,
  TextEncoder,
  TextDecoder,
  URL,
  performance,
  crypto,
};

const bundle = (entry: string) =>
  Effect.tryPromise({
    try: () =>
      build({
        configFile: false,
        logLevel: "silent",
        build: {
          write: false,
          minify: false,
          lib: { entry, formats: ["iife"], name: "browserCheck", fileName: "browser-check" },
        },
      }),
    catch: (cause) => new BrowserCheckFailed({ cause }),
  }).pipe(
    Effect.map((result) =>
      Array.ensure(result)
        .flatMap((built) => ("output" in built ? built.output : []))
        .flatMap((chunk) => (chunk.type === "chunk" ? [chunk] : [])),
    ),
  );

/** The sandbox's global object, where the bundle leaves its outcome. */
interface Sandbox extends Readonly<typeof webGlobals> {
  outcome?: unknown;
}

/** Run `code` as a page would, and wait for the outcome it leaves on `globalThis`. */
const runInSandbox = (code: string) => {
  const sandbox: Sandbox = { ...webGlobals };
  runInNewContext(code, sandbox);
  return Effect.tryPromise({
    try: () => Promise.resolve(sandbox.outcome),
    catch: (cause) => new BrowserCheckFailed({ cause }),
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Schema.String))));
};

describe("in a browser", () => {
  it.effect("bundles with no Node built-in and runs a transaction on web globals alone", () =>
    Effect.gen(function* () {
      const chunks = yield* bundle(page);
      expect(chunks).toHaveLength(1);
      const code = chunks.map((chunk) => chunk.code).join("\n");
      // Vite stubs a Node built-in a browser bundle imports, even one never called.
      expect(code).not.toContain("externalized for browser compatibility");
      expect(yield* runInSandbox(code)).toEqual(["Order/o-1", "Stock/apple"]);
    }),
  );

  it.effect("bundles the whole barrel without Alchemy, which hosts models on a server", () =>
    Effect.gen(function* () {
      const modules = (yield* bundle(barrel)).flatMap(({ moduleIds }) => moduleIds);
      expect(modules).toContainEqual(expect.stringContaining("/src/DomainStore.ts"));
      expect(modules).not.toContainEqual(expect.stringMatching(/alchemy/u));
    }),
  );

  it.effect("decides on an ontology's Alchemy aggregate without what hosts a model", () =>
    Effect.gen(function* () {
      const chunks = yield* bundle(offline);
      const modules = chunks.flatMap(({ moduleIds }) => moduleIds);
      expect(modules).toContainEqual(expect.stringContaining("/src/DomainOntology.ts"));
      expect(modules).not.toContainEqual(
        expect.stringMatching(/@alchemy\.run\/domain\/\w+\/(Kernel|Model|Platform)\./u),
      );
      expect(yield* runInSandbox(chunks.map(({ code }) => code).join("\n"))).toEqual(["hello"]);
    }),
  );
});
