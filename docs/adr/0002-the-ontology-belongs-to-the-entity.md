# The type hierarchy belongs to the entity, and spans one aggregate

The apps model their data as supertype/subtype hierarchies drawn from ontologies such as Basic Formal Ontology and Schema.org, but today the hierarchy is declared only in its encodings: effect-drizzle-ext's `defineTree`, effect-jsonapi's `Resource.family`. We declare it once, on the entities in effect-domain, and derive the tree, the resource family and the RDF classes from it, because "a book is a work" holds without any database. A type may have several supertypes (the ontology is a DAG), which the single-parent tree must learn to encode. An aggregate spans a hierarchy rather than one concrete type: an instance keeps one id and one version history for its whole life, refinement is a command on it, and it loads without knowing its type in advance.

## Considered Options

- **One aggregate per concrete type.** Simpler to type, but refinement becomes a move between aggregates and loading by id needs the type up front.
