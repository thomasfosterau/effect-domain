# effect-domain

The language shared by effect-domain and the libraries it joins: an application's entities are defined once here, and the database, JSON:API and sync layers are encodings of them.

## Language

### The model

- **Entity**: The canonical in-memory representation of one domain thing, as the program works with it: an id and a state schema, free of any storage or wire concern. _Avoid_: Model, resource, row, record
- **Aggregate**: One consistency unit: an entity plus the commands that change it. _Avoid_: Actor, document
- **Instance**: One entity value, named by its id and stored at a version.

### Encodings

- **Encoding**: A mapping of an entity to and from one external form (a table row, a JSON:API resource object); never a second definition of the entity. _Avoid_: Model, schema (for the external form)
- **Table encoding**: The encoding of an entity as rows of the application's database tables. _Avoid_: Drizzle model, table schema
- **Resource encoding**: The encoding of an entity as a JSON:API resource: its type, attributes and relationships. _Avoid_: Resource model, API model

## Relationships

- An **Aggregate** defines exactly one **Entity**.
- An **Entity** has at most one **Table encoding** and at most one **Resource encoding**.
- An **Encoding** is derived from its **Entity** by default and overridden only where the external form differs.

## Example dialogue

> **Dev:** "The `articles` resource has a `slug` attribute the entity doesn't. Do I add it to the resource?"
>
> **Domain expert:** "If the program needs the slug, it belongs on the **Entity**, and the **Resource encoding** picks it up. A field only the wire has is an override on the encoding, never a second definition."

## Flagged ambiguities

- "model" meant the `Resource.make` definition in the apps and the aggregate state in the kernel. Resolved: the **Entity** is the model; a resource is one of its **Encodings**.
