/** The platform on the in-memory backend, in both of its transaction modes. */
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe } from "vite-plus/test";
import { Accounts, contract, transactions, Users } from "./DomainPlatform.suite.ts";

const platformOn = (backend: typeof Testing.layer) => () =>
  DomainPlatform.layer([Accounts, Users], { pollInterval: "5 millis" }).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Testing.repository(Accounts),
        Testing.repository(Users, { unique: { users_email_unique: ["email"] } }),
        Testing.domainStore,
      ),
    ),
    Layer.provideMerge(Layer.fresh(backend)),
  );

const run = (backend: typeof Testing.layer) => {
  const platform = platformOn(backend);
  contract(() => ({ platform: platform(), settle: Effect.void }));
  transactions(platform);
};

describe("with interactive transactions", () => {
  run(Testing.layer);
});
describe("with staged transactions", () => {
  run(Testing.layerStaged({ attempts: 20 }));
});
