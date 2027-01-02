# Example: a website

One domain, declared once in [`src/Domain.ts`](src/Domain.ts), and everything a website needs from it: PostgreSQL tables, a JSON:API, a sync engine and linked data. It is not published.

The domain is a blog with notes. A `CreativeWork` is an `Article`, a `BlogPosting` (which is an `Article`) or a `Note`; works have a `Person` as author, are about `Concept`s, and cite each other through `Citation`s. Works are drafted, edited, tagged, published and refined: `RefineToBlogPosting` turns an article into a blog post without changing its id, and a blog post overrides `Publish` to refuse one that is about nothing.

The works are an [Alchemy Domain](../../docs/README.md#alchemy-domain-models-experimental) aggregate, `WorkAggregate`, so a view counts their edits in each write's own transaction. People, concepts and citations are kernel aggregates, and both kinds commit together.

| Module | What it adds | Adapter |
| --- | --- | --- |
| [`Domain.ts`](src/Domain.ts) | Types, their Schema.org and SKOS correspondences, commands and reads |  |
| [`Model.ts`](src/Model.ts) | The Alchemy model the server hosts, and its view. A browser needs only `Domain.ts` |  |
| [`schema.ts`](src/schema.ts), [`Database.ts`](src/Database.ts) | Tables, views, foreign keys and every port over PostgreSQL | `effect-drizzle-ext-domain` |
| [`Api.ts`](src/Api.ts), [`Server.ts`](src/Server.ts) | Resources, CRUD, actions, atomic operations and `ETag`s | `effect-jsonapi-domain` |
| [`Sync.ts`](src/Sync.ts) | Collections, commands decided offline, named queries | `legation-domain` |
| [`Rdf.ts`](src/Rdf.ts) | The vocabulary as RDFS, and instances to RDF and back | `effect-rdf-domain` |

## Tiers

The same commands and reads are tested at each tier:

- **REST** ([`rest.test.ts`](tests/integration/rest.test.ts)): each request is a transaction on PostgreSQL.
- **Cached** ([`cached.test.ts`](tests/integration/cached.test.ts)): the typed client revalidates what it holds, and an unchanged document costs a `304`.
- **Synced** ([`Sync.test.ts`](tests/Sync.test.ts)): a client decides a command against its replica at once, and the server decides it again.

## Limits

- `about` is stored as an array, which PostgreSQL can't give a foreign key, so a work can name a concept that doesn't exist. `author`, `citing` and `cited` are foreign keys.
- `NotesAbout` crosses a to-many relationship, which legation's predicates can't join. A client syncs the notes and concepts, and evaluates the read over its replica.

## Running it

`vp run test:unit` needs nothing else. `vp run test:integration` needs PostgreSQL with the `pgcrypto` extension available, named as [Contributing](../../docs/CONTRIBUTING.md#toolchain) describes. After changing `schema.ts` or a type, run `vp exec drizzle-kit generate`.
