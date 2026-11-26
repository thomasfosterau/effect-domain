# The entity is canonical; tables and resources are its encodings

The apps were resource-first: `dbColumn` annotations sat on `Resource.make` attributes and tables were derived from resources. We invert that. The entity defined in effect-domain is the canonical in-memory representation the program works with, and the Drizzle table and the JSON:API resource are encodings derived from it. Table metadata rides on the entity's fields as inert `dbColumn` annotations (Drizzle-free, unread by the kernel), and the resource is derived from the entity with per-field overrides, hand-written only where the wire shape genuinely differs. This relaxes the earlier rule that resources are always hand-written.

## Considered Options

- **Resource-first (status quo).** Ties the domain to the wire format; the entity can't exist without JSON:API.
- **Entity with no annotations, separate mapping modules.** Keeps the domain file free of column names, at the cost of restating every field in each mapping.

## Consequences

effect-drizzle-ext's resource-first `./JsonApi` entry stays during migration, so an app can move one entity at a time.
