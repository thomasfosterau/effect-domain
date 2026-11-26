# effect-domain

The language shared by effect-domain and the libraries it joins: an application's entities are defined once here, and the database, JSON:API and sync layers are encodings of them.

## Language

### The model

- **Entity**: The canonical in-memory representation of one domain thing, as the program works with it: an id and a state schema, free of any storage or wire concern. _Avoid_: Model, resource, row, record
- **Aggregate**: One consistency unit: a type hierarchy's entities plus the commands that change them, one instance per id for its whole life. _Avoid_: Actor, document
- **Instance**: One entity value, named by its id and stored at a version.

### Types

- **Ontology**: The application's declared hierarchy of types and the relationships between them: a well-defined subset, not free-form. _Avoid_: Schema, taxonomy
- **Type**: A class of entities in the ontology, the same notion as an RDF class. _Avoid_: Kind, level, resource type
- **Supertype**: A type another type specialises; a type may have several. _Avoid_: Parent level, base
- **Abstract type**: A type with no instances of its own, only through its subtypes. _Avoid_: Marker
- **Concrete type**: A type that instances can have. _Avoid_: Leaf
- **Refinement**: An instance taking a subtype of its current type while keeping its id and history; it never moves up or sideways. _Avoid_: Migration, cast, generalisation

### Open data

- **Declared field**: A field an instance has because its type declares it, typed and decided by commands. _Avoid_: Column, attribute
- **Open statement**: A property and value attached to an instance beyond its declared fields, as imported (from Wikidata, say), carried but never interpreted by the domain. _Avoid_: Extra field, custom field, metadata
- **Asserted class**: A class an imported source states an instance belongs to, kept as an open statement; never the instance's concrete type. _Avoid_: Secondary type

### Encodings

- **Encoding**: A mapping of an entity to and from one external form (a table row, a JSON:API resource object); never a second definition of the entity. _Avoid_: Model, schema (for the external form)
- **Table encoding**: The encoding of an entity as rows of the application's database tables. _Avoid_: Drizzle model, table schema
- **Resource encoding**: The encoding of an entity as a JSON:API resource: its type, attributes and relationships. _Avoid_: Resource model, API model
- **RDF encoding**: The encoding of an entity as RDF: its types as classes and its fields as properties of one subject.

## Relationships

- An **Aggregate** covers one hierarchy of **Types**; each of its **Instances** has a **Concrete type** within it.
- A **Type** has zero or more **Supertypes**; the **Ontology** is a directed acyclic graph, not a tree.
- An **Instance** has any number of **Open statements**, including **Asserted classes** that may contradict the **Ontology**.
- An **Instance** has at most one **Concrete type**; several types on one instance are expressed as a type with several **Supertypes**, never as multiple typing.
- An **Entity** has at most one **Table encoding**, **Resource encoding** and **RDF encoding** each.
- An **Encoding** is derived from its **Entity** by default and overridden only where the external form differs.

## Example dialogue

> **Dev:** "The `articles` resource has a `slug` attribute the entity doesn't. Do I add it to the resource?"
>
> **Domain expert:** "If the program needs the slug, it belongs on the **Entity**, and the **Resource encoding** picks it up. A field only the wire has is an override on the encoding, never a second definition."

## Flagged ambiguities

- "level", "leaf" and "marker" (effect-drizzle-ext's tree) name the table encoding of **Supertype**, **Concrete type** and **Abstract type**. Resolved: the domain says type; the tree's words stay in the table encoding.

- "model" meant the `Resource.make` definition in the apps and the aggregate state in the kernel. Resolved: the **Entity** is the model; a resource is one of its **Encodings**.
