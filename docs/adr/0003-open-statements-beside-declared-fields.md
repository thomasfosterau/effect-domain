# Open statements ride beside the declared fields

To import datasets such as Wikidata, an instance must carry arbitrary properties and values beyond what its type declares, including `rdf:type` classes that contradict the ontology. We accept them as open statements attached to the instance, and keep them out of the instance's type and declared fields: the concrete type and the declared fields stay the closed, checked model that commands decide on, while open statements are carried and re-emitted, never interpreted. Liberal in what we accept, conservative in what we transmit.

## Considered Options

- **Reject what the ontology doesn't declare.** Makes imports lossy, so a re-export no longer round-trips its source.
- **Widen the ontology to fit every import.** Turns a well-defined subset into Wikidata's free-form graph.

## Consequences

Open statements are part of the instance's versioned state: an import that changes them is one command, one version and one outbox entry, under the same conflict check. `decide` sees them as an opaque bag it may replace or merge but never reads. The table encoding stores them as one content-addressed document per version (effect-drizzle-ext-pg's `./Documents`), so an unchanged set copies nothing. The RDF encoding re-emits them as received; the resource encoding and legation leave them out unless a request or collection opts in.

Querying across open statements (every item with a given Wikidata property) is not served by this layout; if it is needed, a SPARQL store fed from the outbox is a read model, not a second source of truth.
