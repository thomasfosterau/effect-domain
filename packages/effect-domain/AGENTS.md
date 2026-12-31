# packages/effect-domain — `@thomasfosterau/effect-domain`

The kernel. The adapter packages build on it; it never imports them. Invariant IDs are defined in [docs/SECURITY.md](../../docs/SECURITY.md#invariant-ids).

## Boundary

- Import only `effect` (a peer), including its unstable `effect/sql`, `effect/persistence` and `effect/reactivity` for the `Sql*` modules, `@thomasfosterau/effect-ext/Query` (a dependency, ADR-0010) for reads, `@thomasfosterau/effect-ext/Langtag` for locales (ADR-0012) and `@thomasfosterau/effect-ext/Edtf` for statement dates (ADR-0014). `src/DomainPlatform.ts`, `src/DomainOntology.ts`, `src/DomainTrait.ts`, `src/DomainErrors.ts` and `src/internal/platform/**` alone also import `@alchemy.run/domain` (ADR-0016), an optional peer pinned to one version. Import its subpaths, never `Domain.Model` or the root, which a browser bundle would carry; they stay off the root barrel, so nothing else loads Alchemy. The rule `effect-domain/alchemy-stays-in-the-platform` and `tests/browser.test.ts` hold that. Never `node:*`, a driver, Drizzle, effect-jsonapi or legation: the kernel runs in the browser, where `decide` runs against a client replica. The rule `effect-domain/kernel-stays-backend-free` in `fallow-rules.json` enforces it.
- The `Sql*` modules never import a driver package (`@effect/sql-pg`, `@effect/sql-sqlite-*`): those are the application's, and the tests' dev dependencies. Driver-specific SQL goes through `sql.onDialectOrElse`.
- The in-memory backend is public as `./Testing`, one copy shared by the kernel's suites, the adapters' parity suites and the applications' stories. It is off the root barrel and imported by no other kernel module. It enforces exactly the port contracts in [docs/README.md](../../docs/README.md#the-ports): change a contract and the fake together.

## Invariants

- **A transaction is all or nothing, and nesting is a savepoint** (`TX-001`). Never add a write path that bypasses `Transaction.atomically`, and never add change tracking: on an interactive backend writes go to it as they happen.
- **A staged batch commits once, guarded, after the work succeeds** (`TX-003`). `Transaction.staged` is the only deferred flush, for backends without interactive transactions: only a commit conflict re-runs the work, a bounded number of times, and the work's own failures are never retried.
- **Ports require `InTransaction`** (`TX-002`). Every repository and outbox operation keeps it in its requirements.
- **The expected version is the one the decision was made on** (`AGG-001`). `send` saves with the loaded version; don't add a read between the load and the save (`revert` reads the past version first).
- **Events record only an accepted change, in the same transaction** (`AGG-002`). A rejection, a conflict or `Unchanged` records nothing.
- **Refinement moves only downward** (`TYPE-001`), and **a type keeps every inherited field** (`TYPE-002`). Never add an upward or sideways move, or a way to drop a supertype's field; a malformed declaration (including a correspondence, `TYPE-003`) throws `DeclarationError` at module load.
- **A type belongs to at most one aggregate** (`AGG-004`). `Aggregate.partition` places every type under exactly one root or none; never let a supertype outside the aggregate contribute commands, or a rooted aggregate store a type it does not cover.
- **Field roles hold at every boundary** (`FIELD-001` to `FIELD-004`). A kernel-managed field never comes from a payload, a write-once field never changes after create, a sensitive field never leaves the server, and a subtype keeps every role it inherits. Roles are inert annotations encodings read; never model them as `VariantSchema` variants (ADR-0013).
- **A relationship's targets are checked at commit, never in `decide`** (`REL-001`): a backend reports a missing or out-of-range target as `ConstraintViolated` on the relationship's `<domain>.<field>` constraint, and `Relationship.rejectOutOfRange` turns it into `RelationshipOutOfRange`. Inverses are derived, never stored; a malformed relationship declaration throws `DeclarationError` (`REL-002`).
- **A trait is never a type and never an aggregate** (`TRAIT-001`, `TRAIT-002`). Its commands join the including type's aggregate and change only the trait's fields; a field clash between traits, or with the type's own or inherited fields, throws `DeclarationError`.
- **Stamps are filled at commit** (`STAMP-001`, `TENANT-001`, `ARCHIVE-001`). `send` reads the clock, actor and tenant and stamps the next state after the handler decides; never pass them to a handler, and never add a hard delete.
- **Every save carries its change, and a revert reads history, not a payload** (`HISTORY-001`). `send` builds the `History.Change`; never let a handler or command supply one, and never add a write that alters a past version.
- **A stated version is checked before the handler runs** (`HISTORY-002`). `StaleVersion` is the caller's stale view; `VersionConflict` is a race. Never merge them.
- **The SQL backend writes only in the open transaction** (`TX-001`, `TX-002`, `AGG-001`, `AGG-003`). `SqlTransaction.layer` never joins an ambient transaction; every port operation checks for one with `openClient` and dies with `NoOpenTransaction` without it, and never opens one. `SqlRepository.save` creates with `ON CONFLICT (id) DO NOTHING` and updates guarded on `version = expected`, a write returning no row is `VersionConflict`, a named constraint violation is `ConstraintViolated`, and other driver failures go through `fromSqlError`. A save invalidates only through the transaction's `Reactivity`, which the client defers to the commit.
- **Tenant scope reaches loads and reads** (`TENANT-001`). Every `Repository.load` passes what it read through `Aggregate.scopeLoaded`; `Read.run` hands the implementation the query `Read.narrow` confines to `CurrentTenant`, and fails `CrossTenantAccess` for a tenant-scoped read with none. Never add a read path that skips `narrow`, or a load that skips `scopeLoaded`.
- **Idempotency keys are scoped** (`IDEM-001`). `SqlIdempotency` stores a key under the current tenant and actor with a digest of the request; never store or look one up by the client's key alone.
- **Every read implementation agrees with `Read.evaluate`** (`READ-001`). A backend's `read.Implementation` runs the query `Read.run` gives it (the read's own filter, the caller's query and the tenant scope, from `Read.narrow`) with `Query.run`'s semantics (an `Option` field is a nullable column, `None` sorts first ascending); `Testing.verifyReads` is the check, and a new read feature adds a conformance case.
- **A hosted model's command is one transaction with its views and policies** (`TX-001`, `TX-004`). Deliveries queue in the transaction's frame and drain first in, first out before it ends: a view key drops a delivery that arrives after a later one from its source. Never deliver after the commit, and never read or write a hosted instance outside the frame.
- **A hosted decision holds what it read** (`READ-002`). Open every instance through `DomainStore.open` before loading its state, in the order Alchemy gives them, and `confirm` each one that records nothing.
- **A hosted model's rules are checked before its save** (`RULE-001`), and **its command ids apply once** (`IDEM-002`).
- **A hosted instance's concerns are the platform's** (`STAMP-001`, `TENANT-001`, `ARCHIVE-001`). `settle` in `host.ts` refuses, stamps and re-encodes what was folded, and the rules, the save and the reply read only the stamped state. Every path that saves (a command, a decision, a revert) goes through it, and every read of an instance or its events through `load`, which checks the tenant.
- **`DomainOntology.on` is written for Alchemy's prover**, which reads its source: no `Match`, `Option.match`, `typeof` or bare global there. What the prover can't read is an exported function in `src/internal/platform/extent.ts`, which it takes to be pure. After changing it, run `Prove.report` on `tests/fixtures/Shelf.ts`.
- **A part of Alchemy the platform does not support is refused when the model is built**, with `ModelNotHostable`. When an upgrade adds a part to `Platform`, refuse it until it is supported.
- **Handlers have no requirements.** `decide` is an `Effect<_, Rejection, never>`, so it runs identically offline and on the server. Anything that needs a service belongs outside the handler.

## Terms

The glossary, and how each term relates to Alchemy Domain's, is [CONTEXT.md](../../CONTEXT.md).

- **Aggregate**: one consistency unit, defined by `Aggregate.make` with an id schema (encoding to a string), a state schema and its event schemas.
- **Instance**: one aggregate value, named by its id, stored at a **version** (`0n` when created, +1 per accepted change).
- **Command**: a tagged value an aggregate handles; **creating** (`.creates`) or **updating** (`.handles`).
- **Decision**: a handler's result, `Accepted` (next state and events) or `Unchanged`.
- **Receipt**: what `Aggregate.send` returns for an accepted command: the id, state, version and events.
- **Rejection**: a handler's typed failure, a `Schema.TaggedError` of the application's.
- **Outbox entry**: one accepted command's encoded events, keyed by aggregate, id and version.
- **Type**: a class of the ontology, declared by `Type.make` with its own fields and its supertypes; every type is instantiable.
- **Extent**: a type and all its subtypes, from `Ontology.make(...).extent`; an aggregate over a type stores `ontology.instance(type)`.
- **Correspondence**: a link from a type (`Type.make`'s `correspondences`) or a field (`Correspondence.annotate`) to a published term's IRI, equivalent, narrower or close; only the first two are emitted as classes (`TYPE-003`).
- **Root type**: the type a rooted aggregate is declared on (`Aggregate.forRoot`); the aggregate covers its extent, less cross-root types assigned elsewhere, and its repository is keyed by the root.
- **Partition**: an ontology divided into aggregates by their roots (`Aggregate.partition`), with each cross-root type's assignment.
- **Field role**: kernel-managed, sensitive or write-once, an annotation on a declared field from `FieldRole`, which every encoding honours.
- **Trait**: fields and commands from `Trait.make` a type includes (`Type.make`'s `traits`); its commands join the type's own aggregate, and it has no instances (ADR-0011).
- **Stamped field**: a kernel-managed field `send` fills at commit (`Stamp`): the tenant (`Tenancy`), the created and updated stamps (`Audit`) and `archivedAt` (`Archive`).
- **Change**: what one save did (`create`, `update`, `archive` or `restore`), when, by whom and with which details (`History.withDetails`).
- **History**: an instance's versions with their changes, a port (`aggregate.History`) that only a backend keeping versions fills (ADR-0015).
- **Open statement**: a property and value an instance carries beyond its declared fields (`OpenStatement`), versioned with it and never interpreted.
- **Policy**: experimental reactions, each "when this event is recorded, send that command", from `Policy.on`, which `Policy.run` follows inside the caller's transaction.
- **Read**: a declared fetch of a type's extent (`Read.make`), rows of its fields and computed fields, filtered, sorted and windowed by effect-ext's `Query`; `Read.evaluate` is its in-memory implementation, which every backend's `read.Implementation` agrees with (`Testing.verifyReads`).
- **Locale**: an experimental language an instance's translatable fields (`FieldRole.translatable`) are written in: its base locale in its declared fields, every other one a facet with its lineage, written by `Locale.patch` and served by `Locale.resolve` and reads given `locales` (ADR-0012).
- **Relationship**: a declared field holding target ids (`Relationship.one` / `.many`), with a range type over its extent, a cardinality and an optional named inverse; resolved per type by `ontology.relationships`.

## Tests

- `tests/DomainPlatform.suite.ts` holds the platform's suites over the Alchemy models in `tests/fixtures/Bank.ts`. `contract` is what any platform does, run on Alchemy's own in-memory one too, so an upgrade that changes it shows there first; `transactions` is what ours adds. Both run in memory, staged, on SQLite and (with two servers racing) on PostgreSQL. `tests/DomainPlatform.test.ts` covers what is refused.
- `tests/DomainOntology.suite.ts` does the same for an ontology, over the model in `tests/fixtures/Shelf.ts`: `contract` on any platform, `stamped` on ours, `reverts` on a backend that keeps history. `tests/DomainOntology.test.ts` covers what is refused at declaration.
- `tests/Sql.suite.ts` is the SQL backend's contract suite, run on node:sqlite in memory by `tests/Sql.sqlite.test.ts` and on PostgreSQL by `tests/integration/postgres.test.ts` (`vp run test:integration`), which also races two writers on separate connections. `tests/integration/global-setup.ts` creates a fresh database on the `PG*` server, or uses `DATABASE_URL_TEST`.
