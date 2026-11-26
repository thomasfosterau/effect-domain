# Open statements ride beside the declared fields

To import datasets such as Wikidata, an instance must carry arbitrary properties and values beyond what its type declares, including `rdf:type` classes that contradict the ontology. We accept them as open statements attached to the instance, and keep them out of the instance's type and declared fields: the concrete type and the declared fields stay the closed, checked model that commands decide on, while open statements are carried and re-emitted, never interpreted. Liberal in what we accept, conservative in what we transmit.

## Considered Options

- **Reject what the ontology doesn't declare.** Makes imports lossy, so a re-export no longer round-trips its source.
- **Widen the ontology to fit every import.** Turns a well-defined subset into Wikidata's free-form graph.
