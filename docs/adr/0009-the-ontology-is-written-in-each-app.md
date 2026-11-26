# The ontology is written in each app, with declared correspondences

Each app writes its own ontology in TypeScript, and that code is the source of truth: published ontologies (Schema.org, BFO, FRBR) are never generated into it on build, though an importer may scaffold types once from a Turtle or OWL file for the app to own. Open statements (ADR-0003) let an app carry what its ontology doesn't yet declare. Each type, field and relationship may declare correspondences to terms of published ontologies, with a strength: equivalent (`owl:equivalentClass`, `owl:equivalentProperty`), narrower (`rdfs:subClassOf`, `rdfs:subPropertyOf`) or close (`skos:closeMatch`). The correspondences are the documentation: they are data on the declaration, not prose beside it, so each encoding and any generated reference can read them.

We considered generating types from the published OWL on every build; it would track upstream exactly but bind each app's domain to upstream's changes and to everything upstream says that the app doesn't mean.

## Consequences

The RDF encoding gives each instance its own type as `rdf:type`, plus every term its type and supertypes are equivalent to or narrower than, so a `Seminar` narrower than `schema:EducationEvent` is also emitted as one; a close correspondence is documented but never emitted as a type. An app's ontology can be published as RDFS with its correspondences, from the same declarations.
