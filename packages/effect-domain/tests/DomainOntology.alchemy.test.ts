/** An ontology on Alchemy's own in-memory platform, which knows nothing of one. */
import * as InMemory from "@alchemy.run/domain/InMemory";
import { describe } from "vite-plus/test";
import { contract } from "./DomainOntology.suite.ts";

describe("on Alchemy's in-memory platform", () => {
  contract(() => {
    const { layer, control } = InMemory.make({ manual: true });
    return { platform: layer, settle: control.drain };
  });
});
