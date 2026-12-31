/** An ontology on the platform over the in-memory backend, in both of its transaction modes. */
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe } from "vite-plus/test";
import { contract, reverts, stamped, Works } from "./DomainOntology.suite.ts";

const run = (backend: typeof Testing.layer) => {
  const platform = () =>
    DomainPlatform.layer([Works]).pipe(
      Layer.provideMerge(Layer.mergeAll(Testing.repository(Works), Testing.domainStore)),
      Layer.provideMerge(Layer.fresh(backend)),
    );
  contract(() => ({ platform: platform(), settle: Effect.void }));
  stamped(platform);
  reverts(platform);
};

describe("with interactive transactions", () => {
  run(Testing.layer);
});
describe("with staged transactions", () => {
  run(Testing.layerStaged({ attempts: 20 }));
});
