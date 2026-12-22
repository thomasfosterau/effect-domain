/**
 * The domain as linked data: its ontology published as RDFS with its
 * Schema.org and SKOS correspondences, and its instances to RDF and back.
 */
import { RdfEncoding, Vocabulary } from "@thomasfosterau/effect-rdf-domain";
import { ontology } from "./Domain.ts";

export const encoding = RdfEncoding.make(ontology, {
  vocabulary: "https://example.org/ns#",
  base: "https://example.org/id/",
});

/** The ontology's RDFS, OWL and SKOS description. */
export const vocabulary = Vocabulary.publish(encoding);
