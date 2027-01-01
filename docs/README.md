# effect-domain guide

How the kernel models a domain, what each port promises, and how the adapters fill them. Each export's doc comment is its reference.

> The kernel is moving onto Alchemy Domain ([ADR-0016](adr/0016-aggregates-are-alchemy-domains-hosted-on-our-ports.md), [plan](alchemy-migration.md)). This guide describes it as it is today; what is already there is [Alchemy Domain models](#alchemy-domain-models-experimental).

## The rules the design follows

1. **The database is the source of truth.** An aggregate is loaded from and saved to the application's own tables through its `Repository`. Events are a by-product recorded in the outbox, never the record; nothing replays them to rebuild state.
2. **The consistency boundary is a transaction, not an actor.** `Transaction.atomically(work)` is all or nothing (`TX-001`) and has no change tracking: on a backend with interactive transactions every write goes straight to it inside the open transaction, and on one without (Cloudflare D1) the staged-batch mode commits the writes as one version-guarded batch ([below](#staged-batches)). One command per transaction is the default; a JSON:API `atomic:operations` request or a legation push batch runs all its commands in one.
3. **The kernel is backend-free.** It imports only `effect` and effect-ext's `Query` and `Langtag` ([ADR-0010](adr/0010-adapters-live-in-their-library-repositories.md)), except that `./DomainPlatform` imports `@alchemy.run/domain` ([ADR-0016](adr/0016-aggregates-are-alchemy-domains-hosted-on-our-ports.md)), so `decide` runs in the browser against a client replica and again on the server against the database.
4. **JSON:API is a transfer layer.** Resources stay hand-written; an adapter maps them to commands and an aggregate's state back to a resource.
5. **A library's core never depends on the kernel.** Each adapter is a package in the repository of the library it adapts, and only that package depends on effect-domain ([ADR-0010](adr/0010-adapters-live-in-their-library-repositories.md)). A command is one more way to write a legation mutation.
6. **Versioned, hierarchical models are first-class.** `VersionTree.define` declares a tree of levels whose every change appends a version (`VersionTree.fromOntology` derives it from an ontology, so the hierarchy is stated once); an adapter stores it (effect-drizzle-ext's version chains, effect-orm's `effect-orm-domain`), and an aggregate can live on one, with the chain's head version as its concurrency token.

## Types and the ontology

`Type.make(name, { supertypes, fields })` declares a type ([ADR-0002](adr/0002-the-ontology-belongs-to-the-entity.md)). A type inherits every supertype's fields and may have several supertypes, so the ontology is a DAG; a field it declares again must narrow the inherited one, which the compiler checks, and a field two supertypes declare with different schemas is a `DeclarationError` unless the type declares it itself (`TYPE-002`). A supertype that already descends from a type of the same name is a cycle, also a `DeclarationError`. Every type is instantiable.

`Ontology.make([...types])` collects the types, rejecting a duplicate name or a supertype that isn't listed. `ontology.extent(type)` is the type and every subtype; `ontology.instance(type)` is the schema of an instance anywhere in the extent, which is the state an aggregate over that type stores:

- An **instance** is `{ type, fields, statements }`: its instance type's name, its declared fields, and its open statements.
- **Refinement** (`Type.refine(instance, Subtype, addedFields)`) moves an instance to a strict subtype of its instance type, adding the fields the subtype declares; it fails `InvalidRefinement` for a move up, sideways or to the same type, or when the fields don't decode (`TYPE-001`). Deciding it as a command on the instance's aggregate keeps its id and appends to its history.
- **Open statements** ([ADR-0003](adr/0003-open-statements-beside-declared-fields.md)) are the properties and values an import supplied beyond the declared fields, each an IRI-named property with a `Reference` or `Literal` value. They are versioned with the instance; a handler may replace or `OpenStatement.merge` them but never interprets them, and `OpenStatement.assertedClasses` lists the `rdf:type` classes they assert, which are never the instance type.

### Correspondences

Each type, field and relationship may declare correspondences to terms of published ontologies ([ADR-0009](adr/0009-the-ontology-is-written-in-each-app.md)), each an IRI with a strength: `Correspondence.equivalent` (`owl:equivalentClass` / `owl:equivalentProperty`), `Correspondence.narrower` (`rdfs:subClassOf` / `rdfs:subPropertyOf`) or `Correspondence.close` (`skos:closeMatch`). A type's go in `Type.make`'s `correspondences`; a field's (a relationship is a declared field) are an annotation on its schema, `Correspondence.annotate(...)`. `Type.make` throws `DeclarationError` for a malformed IRI or one IRI named twice on one term (`TYPE-003`).

Encodings read them, never the kernel: `Correspondence.classesOf(type)` lists the published classes an instance of the type belongs to (every equivalent or narrower term of the type and its supertypes; never a close one), which the RDF encoding emits as `rdf:type`s beside the type's own; `Correspondence.fields(type)` gives each field's correspondences, inherited ones included; and `Correspondence.predicate` names the OWL, RDFS or SKOS term for publishing the ontology as RDFS. The kernel stores IRIs as strings and depends on no RDF library.

## Field roles

A few facts about a declared field hold at every boundary, so the kernel declares them once, as annotations on the field's schema that every encoding reads ([ADR-0013](adr/0013-encodings-read-field-roles.md)). Everything else an encoding needs (column names, attribute names, predicates) stays in its own library's annotations, beside these.

- `FieldRole.managed(schema)`: an id, version or audit stamp, set at commit and never taken from a payload (`FIELD-001`).
- `FieldRole.sensitive(schema)`: kept in state and the table encoding, never in the resource encoding, a legation replica or RDF; `FieldRole.exposedFields(type)` is what may leave the server (`FIELD-003`).
- `FieldRole.writeOnce(schema)`: set on create, never changed after (`FIELD-002`).
- `FieldRole.translatable(schema)` (experimental): text with a value per locale ([below](#locales-experimental)).

Roles inherit with the fields they mark, and a subtype that narrows a field keeps its roles (`FIELD-004`). `FieldRole.createInput(type)` and `FieldRole.updateInput(type)` are the payload schemas, which refuse the fields they forbid; an aggregate's commands can be declared from their fields. In a handler, `FieldRole.create(type, input, managedValues)` and `FieldRole.update(type, instance, patch)` build the next instance and fail `FieldRoleViolated` on a smuggled managed field or a changed write-once one; `FieldRole.checkTransition` checks a next state built by hand.

## Relationships

A relationship ([ADR-0005](adr/0005-relationships-belong-to-their-subject.md)) is a field of its subject declared with `Relationship.one(range, { inverse, id })` or `Relationship.many(...)`. The field holds target ids (`Schema.String` unless `id` names a branded schema), so the subject's commands change it, it is versioned with the subject and subtypes inherit it; when a subject may have no target, declare it with `Relationship.optional(...)`, whose field holds an `Option` of the id, or wrap a to-one relationship in `Schema.optionalKey`. The range is named, so a type may relate to itself or to a type declared later, and targets may be any instance of the range's extent. A subtype may redeclare an inherited relationship to narrow its range.

`Ontology.make` checks the declarations (`REL-002`) and resolves them: `ontology.relationships(type)` lists a type's relationships with their domain (the type that first declares them), range, cardinality, inverse and constraint name `<domain>.<field>`; `ontology.inverses(type)` lists the inverses that reach an instance of `type`, which encodings derive and nothing stores; `ontology.targets(instance)` gives the encoded ids each relationship holds.

`decide` cannot load a target, so the backend checks targets at commit (`REL-001`): a missing target, or one whose instance type is outside the range, is a `ConstraintViolated` on the relationship's constraint, which `Relationship.rejectOutOfRange(ontology, type)(aggregate)` maps to the typed `RelationshipOutOfRange`. `Testing.repository(aggregate, { ontology })` checks targets across every repository of the same in-memory backend. A relationship with facts of its own is reified: an ordinary type with a relationship to each end.

## Traits

A trait ([ADR-0011](adr/0011-traits-ship-behaviour-a-type-opts-into.md)) is behaviour a library or an application ships for types to include: `Trait.make(name, { fields, events })` declares the fields it adds, and `.handles(Command, decide)` the commands that change them. `Type.make(name, { traits })` includes it: the type gains the trait's fields as if it declared them (so encodings, field roles and correspondences treat them as its own), and its subtypes inherit the trait. A trait is not a type: it has no instances, extent, URL or RDF class.

A trait's commands join the aggregate its including type belongs to, registered on the member nearest the root that includes it, so a trait never forms an aggregate or crosses a boundary. The nearest-handler rule decides between them, and a command a type declares itself beats its trait's on the same type. A trait's handler sees the instance through `Trait.Including<Fields>` and changes only the trait's fields and the statements; the kernel keeps every other field of the stored instance (`TRAIT-001`). Two traits declaring one field on a type, a trait and the type's own field of one name, or a trait field replacing an inherited one with a different schema, throw `DeclarationError` (`TRAIT-002`).

## Reads

A read ([ADR-0006](adr/0006-reads-are-declared-in-the-domain.md)) is a declared, persistence-neutral way to fetch a type's extent: `Read.make(name, { ontology, type, parameters, computed, supertypes })`. Its rows hold each instance's encoded `id`, its instance type's name as `type`, the read type's declared and inherited fields (a subtype's own fields stay out of a supertype's read) and computed fields, each a pure function of the instance's fields built with the `field` the `computed` option receives. A trait adds its own computed fields (`Trait.make`'s `computed`) to every read of an including type, and a read that names `supertypes` (reads on supertypes of its type) takes their computed fields, parameters and filters too; a computed field or parameter that two of them declare, or one named `id`, `type` or after a field, throws `DeclarationError`. `.where((params, row) => filter)` narrows the read by its parameters.

The filter, sort and window a read accepts are effect-ext's `Query`: `read.fields` builds them typed against the row, and `read.Query` is the JSON codec of a whole query, refusing unknown fields. `Query.exists` crosses any relationship or inverse of the read type, and the related record's fields are its range type's (with `id` and `type`, without computed fields); nested paths (`address.city`) reach struct fields. `Read.evaluate(read, instances, params, query)` is the in-memory implementation every read has; a backend provides its own as `read.Implementation`, and `Read.run(read, params, query)` answers through whichever is in context, in the current tenant (`TENANT-001`). `Testing.reads(read)` evaluates over the committed instances of every `Testing.repository`, and `Testing.verifyReads(run)` runs the read conformance suite (`Testing.readConformance`: an ontology, the instances to seed, the reads and the cases) through a backend's implementation, reporting each case whose rows differ from the in-memory ones.

## Locales (experimental)

A type marks its translatable fields with `FieldRole.translatable`; the rest are shared ([ADR-0012](adr/0012-translatable-fields-live-in-locale-facets.md)). An instance's declared fields hold its translatable fields in its **base locale**, and its optional `localisation` holds a **facet** for every other locale, keyed by BCP 47 tag (effect-ext's `LanguageTag`). A facet holds some or all of the translatable fields; one it lacks is served from the base. Every locale shares the instance's id, history and version: a command writes any locale and appends one version of the whole instance, and `decide` sees every locale.

In a handler, `Locale.patch(type, instance, tag, values, translated?)` writes translatable fields in one locale (the first locale written becomes the base) and moves that locale's **revision** on. With `translated: { from, method }` the facet records its **lineage**: the source locale, the source's revision and whether a person or a machine translated it; an unknown source fails `UnknownLocale`. `Locale.stale(instance)` lists the facets whose source has been written since, and `Locale.isStale` checks one. Change translatable fields through `Locale.patch`, since `Type.patch` and `FieldRole.update` don't move a revision on.

`Locale.resolve(instance, preferences)` serves an instance's fields in the first locale it carries by RFC 4647 lookup (`de-CH-1996`, then `de-CH`, then `de`), or its base, and reports the locale it served. A read of a type with translatable fields resolves every row this way with `Read.run(read, params, query, { locales })`, so a `Query` on a translatable field filters and sorts in the served locale, and each row carries `locale` (`None` for an instance no locale has been written for). The read conformance suite has locale cases, and `Read.Implementation.run` receives the preferences. The default SQL repository stores the localisation in the state's JSON; the keyed table encoding of ADR-0012 belongs to effect-drizzle-ext's adapter.

## Tenancy, audit stamps and archiving

Three concerns cut across every type, so the kernel declares their fields once and fills them at commit. They are shaped as traits ([ADR-0011](adr/0011-traits-ship-behaviour-a-type-opts-into.md)): fields a type includes and, for archiving, the commands that go with them, joining the aggregate the type already belongs to. Each is a set of stamped fields, kernel-managed (`FIELD-001`) and annotated with what they record, which a type spreads into its own and its subtypes inherit:

- `Tenancy.fields` (`tenantId`): the instance's tenant, stamped on create from `Tenancy.CurrentTenant`. A command on it from any other tenant, or with none in scope, fails `CrossTenantAccess` before the handler runs, and so does creating one with no tenant (`TENANT-001`). A repository's `load` fails `CrossTenantAccess` for such an instance too (it passes what it read through `Aggregate.scopeLoaded`). `Read.run` runs in the current tenant: the implementation receives the query `Read.narrow` confines to it, so a row, and every instance a relationship or inverse reaches, matches only when stamped with that tenant; a read of a tenant-scoped type with no tenant in scope fails `CrossTenantAccess`. Through a type whose extent mixes tenant-scoped and other types only the other types' instances match, since it has no tenant field to test: read a tenant-scoped subtype on its own read.
- `Audit.fields` (`createdAt`, `createdBy`, `updatedAt`, `updatedBy`): stamped from `Clock` and `Audit.CurrentActor`, the creation pair once and the update pair on every accepted change (`STAMP-001`). With no actor in scope the actor stamps are empty.
- `Archive.fields` (`archivedAt`): nothing is hard-deleted. Register `.handles(Archive.Archive, Archive.archive)` and `.handles(Archive.Restore, Archive.restore)`, and list `Archive.Archived` and `Archive.Restored` in the aggregate's events. An archived instance accepts no other command, failing `InstanceArchived` (`ARCHIVE-001`), and a default read leaves it out with `Archive.isActive` (`ARCHIVE-002`).

`Aggregate.send` fills the stamps of a rooted aggregate's next state after the handler decides, replacing anything the handler put there, so a handler needs no service and `FieldRole.create` asks only for the managed fields that are not stamped. `Stamp.stamped(kind)` stamps a field under another name.

## Aggregates

`Aggregate.make(name, { id, state, events })` defines an aggregate; `.creates(Command, decide)` and `.handles(Command, decide)` register its commands. Each handler is an Effect with no requirements:

- A **creating** handler gets the command and `{ id }` and returns `Decision.accept(state, events)`. It fails `AggregateAlreadyExists` when the id is taken.
- An **updating** handler gets the current state, the command and `{ id }`, and returns `Decision.accept(state, events)` or `Decision.unchanged`. It fails `AggregateNotFound` when there is no instance.
- A **rejection** is the handler's own failure: any `Schema.TaggedError`. It is part of `Aggregate.send`'s typed error channel.
- A **constraint rejection** is declared with `.onConstraint(name, (violation, { id, state }) => rejection)`, for a check only the database can make race-free, such as a unique slug: `decide` has no requirements, so it cannot query. When a save fails `ConstraintViolated` for `name`, `send` fails with the aggregate's rejection instead (`AGG-003`), and it joins the typed error channel like a handler's. A violation of an undeclared constraint is a defect.

`decide` returns the next state and the events together, so there is no `evolve` to keep in step with it.

## Aggregates on a root type

An aggregate over a hierarchy is declared on its root type ([ADR-0008](adr/0008-an-aggregate-is-declared-on-a-root-type.md)). `Aggregate.partition(ontology, { roots, assign })` divides the ontology into aggregates: each type belongs to the one root it descends from. A type whose supertypes reach two roots, such as a `Seminar` that is both an `Event` and a `Work`, must be assigned to one (`assign: { Seminar: Event }`), and its subtypes follow it; its other supertypes still give it fields, but none of their commands. An unassigned cross-root type, an assignment to a root the type does not descend from, or a root inside another root's extent is a `DeclarationError` (`AGG-004`).

`Aggregate.forRoot(root, { partition, id, events })` declares the aggregate. It is named after the root, its one repository holds every instance in it, and its state is `partition.instance(root)`. `.handles(Command, decide)` declares a command on the root; `.on(Type).handles(Command, decide)` declares one on a type below it, whose handler receives only instances in that type's extent. Commands are inherited down the extent, and when one arrives the handler declared on the type nearest the instance type runs: no other applicable handler's type is a subtype of it, and between unrelated types (a diamond) the nearer in the instance type's supertypes, in declaration order, wins. A command reaching an instance outside every declaring type's extent fails `CommandNotApplicable`. Refinement is an ordinary command whose handler calls `Type.refine`, so the instance keeps its id and history; `Type.patch` changes inherited fields while keeping the instance type.

## Sending a command

`Aggregate.send(aggregate, id, command)` runs inside the caller's transaction:

1. Load the instance through `aggregate.Repository`.
2. On a rooted aggregate, check the tenant and the archive stamp (`TENANT-001`, `ARCHIVE-001`).
3. Run the command's handler (on a rooted aggregate, the one nearest the instance type). A rejection fails the effect.
4. Fill the next state's stamps from the clock, the actor and the tenant (`STAMP-001`), and save it with the loaded version as the expected one (`AGG-001`). A lost race fails `VersionConflict`; a broken constraint fails the rejection declared for it (`AGG-003`).
5. Encode the events with the aggregate's event schemas and record them in the `Outbox` in the same transaction (`AGG-002`).

Any failure rolls back everything the enclosing `atomically` wrote.

A caller that shows a person a version and later saves their edit passes `{ expected: version }` as a fourth argument: an instance that has moved on fails `StaleVersion { expected, actual }` before the handler runs (`HISTORY-002`). Unlike `VersionConflict`, retrying cannot help; the person has to see the newer state.

## History

Every save carries its `History.Change`: the action (`create`, `update`, `archive` or `restore`), the commit's time and actor, and the details the caller gave with `History.withDetails({ note, minor, proposedBy })` (`HISTORY-001`). A backend that keeps versions stores it with each one and fills the aggregate's `History` port ([ADR-0015](adr/0015-history-is-a-port-of-its-own.md)); one that keeps only the current state ignores it.

`Aggregate.revert(aggregate, id, { version, decide, expected })` takes an instance back to a past version by writing a new one. It reads the past state through the port, and `decide(current, past, { id })` returns the next state and events; `History.reapply(aggregate, current, past)` builds the usual next state, keeping the current instance type and the kernel-managed and write-once fields. The rest is as in `send`. A version the history does not hold fails `VersionNotFound`, and an archived instance has to be restored first, which the same transaction can do.

## Several aggregates in one transaction

Where Alchemy Domain decides one command across several aggregates (`Domain.Decision`), the kernel sends several commands in one transaction: an ordinary Effect inside one `Transaction.atomically`, each command reacting to the `events` in the last one's receipt. Every save and outbox entry in it commits together or not at all (`TX-001`), on whichever backend provides `Transaction`, so the same Effect runs in one SQL transaction on PostgreSQL and in the in-memory backend in a test. It is not a saga, whose steps commit separately and are undone by compensations. A step that may fail without failing the rest runs in a nested `atomically` and handles its failure: only its savepoint rolls back.

```ts
const placeOrder = (order: string, sku: string, quantity: number) =>
  Transaction.atomically(
    Effect.gen(function* () {
      const placed = yield* Aggregate.send(Orders, order, new Place({ sku, quantity }));
      yield* Effect.forEach(placed.events, (event) =>
        Aggregate.send(Stock, event.sku, new Reserve({ order, quantity: event.quantity })),
      );
    }),
  );
```

The outbox still records each step's events, for consumers outside the transaction. On a [staged-batch](#staged-batches) backend a transaction must not send two commands on one instance, since a load sees committed state.

### Policies (experimental)

`Policy` declares the same thing in domain terms, as "when this event is recorded, send that command". `Policy.on(aggregate, Event, react)` starts a policy and `.on(...)` adds to it; `react` gets the event and its source (the instance's `{ id, state, version }`) and returns the commands to send next, each built with `Policy.send(aggregate, id, command)`. Like a handler it needs no service. `Policy.run(policy, first)` sends the first command and then every reaction to its events, and to theirs, depth first in the order the events were recorded, inside the caller's transaction:

```ts
const fulfilment = Policy.on(Orders, Placed, ({ sku, quantity }, { id }) =>
  Policy.send(Stock, sku, new Reserve({ order: id, quantity })),
).on(Stock, Reserved, (_reserved, { id, state }) =>
  state.available < 2 ? [Policy.send(Stock, id, new Restock({ quantity: 10 }))] : [],
);

const placeOrder = Transaction.atomically(
  Policy.run(fulfilment, Policy.send(Orders, "o-1", new Place({ sku: "apple", quantity: 4 }))),
);
```

Every reaction's rejections join the run's typed error channel, so the first one fails the run and the transaction rolls back every step (`TX-001`). A cascade deeper than `maxDepth` (16 by default) fails `ReactionDepthExceeded`, which catches a cycle. An Alchemy Domain policy runs after its event commits instead, so its rejections never undo the command that caused it. The module is experimental: its API may change in any release.

## Alchemy Domain models (experimental)

`@thomasfosterau/effect-domain/DomainPlatform` hosts a model declared with [Alchemy Domain](https://alchemy.run/domain) itself on the kernel's ports ([ADR-0016](adr/0016-aggregates-are-alchemy-domains-hosted-on-our-ports.md)). The model is the one Alchemy's own platforms run; here a command, every view it feeds and every policy it triggers commit in one transaction (`TX-001`). Install `@alchemy.run/domain` and `alchemy` at the exact version the peer range names.

```ts
import * as Domain from "@alchemy.run/domain";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";

// `Account` is a `Domain.Aggregate`, and `Bank` the `Domain.Model` that lists it.
const Accounts = DomainPlatform.aggregate(Account);

const BankLive = Bank.layer(FeesLive).pipe(
  Layer.provideMerge(DomainPlatform.layer([Accounts])),
  Layer.provide([
    SqlTransaction.layer,
    SqlOutbox.layer(),
    SqlDomainStore.layer(),
    SqlRepository.layer(Accounts, { table: "accounts" }),
  ]),
  Layer.provide(PgClient.layer({ url })),
);

const program = Effect.gen(function* () {
  const accounts = yield* Account;
  yield* Transaction.atomically(
    Effect.gen(function* () {
      yield* accounts.send(new Deposit({ id: "a-1", amount: 30 }));
      yield* accounts.send(new Withdraw({ id: "a-1", amount: 12 }));
    }),
  );
});
```

`DomainPlatform.aggregate` makes the kernel's side of an Alchemy aggregate, which any repository stores, so the state stays in a table you define. What Alchemy keeps beside it (each instance's event count, its events, the receipts of the commands it accepted, and each view's state) goes to the `DomainStore` port. An instance stored before the model was hosted keeps its row, and its first command starts its event count at 1.

- **Transactions.** Each `send` opens a transaction, or a savepoint inside yours, so a read after it sees the views it fed. Open yours with the `Transaction` the platform provides, which replaces the one you gave it: on a [staged-batch](#staged-batches) backend that is what lets a second command see the first one's writes (`TX-004`), and any other dies.
- **Policies** run before the commit, so one that dies undoes the command that caused it. One that catches a rejection carries on. More than `maxDepth` deliveries in a row (16 by default) is a `ReactionDepthExceeded` defect. Don't call an external system from one: the transaction may still roll back.
- **Decisions.** `Domain.Decision` reads several instances. Each one it read is unchanged when it commits, including those it did not write (`READ-002`).
- **Rules.** An aggregate's `invariants` and `transitions` and a decision's `transitions` are checked before each save, and a broken one is a `RuleBroken` defect (`RULE-001`). Stored state that already breaks an invariant refuses every command until one repairs it. A model's own `invariants` range over every instance, so they are checked only by Alchemy's prover and stories.
- **Command ids.** A command sent again with the same `commandId` answers with its first receipt and does nothing (`IDEM-002`). Ids are kept apart for each tenant and actor.
- **Conflicts.** The platform runs a transaction it opened again when another writer got in first, `attempts` times at most (3 by default). Alchemy's clients have no typed error for what is left, or for a conflict in a transaction you opened, so it arrives as a defect: `DomainPlatform.surfaceFailures` around the whole transaction turns it back into `VersionConflict` or `TransientFailure`.
- **Expected versions.** `DomainPlatform.expecting(accounts.send(...), version)` sends only if the instance is still at the repository version the caller saw, and fails `StaleVersion` otherwise (`HISTORY-002`).
- **Constraints.** Chain `.onConstraint` on the kernel's side to turn a database constraint into one of the command's declared rejections (`AGG-003`).

Limits, for now:

- Sagas, projections, streams and compactions are refused with `ModelNotHostable` when the model's Layer is built, and so are [stamped fields](#tenancy-audit-stamps-and-archiving) outside [an ontology](#an-ontology-as-an-alchemy-aggregate), and a view or policy that is new to a model with recorded events, since filling it from history is not there yet.
- A view's keys are not scoped to a tenant. Put the tenant in the key, or check it before you serve one.
- Alchemy does not tell a platform about scheduled commands, imports and rewrites, so those die when they are first used.
- One model hosts an aggregate at a time, and every write must go through it. A write straight to the repository, or by an adapter that is not given the aggregate as its `client`, feeds no view and triggers no policy.
- Watching a view or an instance polls it (`pollInterval`, one second by default).
- Inside a policy, waiting for a view with `atLeast` can time out, because the view may be fed after the policy ends.
- A `Domain.Model` is large, so declare it in a file only the server imports.

### An ontology as an Alchemy aggregate

`DomainOntology` makes a root type's extent the state of a `Domain.Aggregate`. `on(root, { partition })` gives the aggregate its `state` and `initial`, and helpers that write its `decide` and `evolve`; `aggregate` then checks the class against the ontology when the module loads, and makes the kernel's side that a repository, the platform and the adapters take.

```ts
const partition = Aggregate.partition(Ontology.make([Work, Book]), { roots: [Work] });
const works = DomainOntology.on("Work", { partition });

class WorkAggregate extends Domain.Aggregate("Work", {
  id: Schema.String,
  state: works.state,
  initial: works.initial,
  commands: [Add, Retitle, Publish, Shelve, Star],
  keyOf: ({ id }) => id,
  decide: {
    ...works.trait(Starrable, ["Book"]).decide,
    Add: works.creates(({ title }) => [new Added({ title })]),
    Retitle: works.handles(["Work", "Book"], (_, { title }) => [new Retitled({ title })]),
    Publish: works.handles(["Work"], (_, { isbn }) => [new Published({ isbn })], alreadyABook),
    Shelve: works.archives(() => [new Shelved({})]),
  },
  evolve: {
    ...works.trait(Starrable, ["Book"]).evolve,
    Added: works.created(({ title }) => ({ type: "Work", fields: { title } })),
    Retitled: works.evolved((work, { title }) => Type.patch(work, { title })),
    Published: works.refined(["Work"], "Book", (_, { isbn }) => ({ isbn, stars: 0 })),
    Shelved: works.archived,
  },
}) {}

const Works = DomainOntology.aggregate(WorkAggregate, { partition });
```

- **Types.** A handler names every type it accepts, subtypes included; leaving a subtype out is a `DeclarationError`, unless the handler given last, here `alreadyABook`, takes it. The names are what lets Alchemy's prover read a handler.
- **Rejections.** `./DomainErrors` has the kernel's failures as `Domain.Rejection`s, under the same tags. A command lists the ones it can meet: `AggregateNotFound` for a handler, `AggregateAlreadyExists` for a creating one, `CommandNotApplicable` where some type is not accepted, `CrossTenantAccess` on a tenant-scoped type, `InstanceArchived` on one that archives. The platform refuses with the last two itself, and dies with them when the command does not list them.
- **Traits.** `DomainTrait.make` declares a trait with Alchemy commands and events. `works.trait` gives its handlers and folds for the types that include it. Two aggregates in one model can share a trait, but Alchemy's API gives a command to one aggregate, so give each its own commands where both are served.
- **Stamps.** The platform fills the [tenant, audit and archive stamps](#tenancy-audit-stamps-and-archiving) after the events are folded, then checks the rules, computes the reply and saves (`STAMP-001`). Until then, and on any other platform, a new instance has the event's time, no actor and an empty tenant.
- **Archiving.** `archives` and `restores` decide a command of your own, and `archived` and `restored` fold its event. An archived instance refuses to have anything else recorded on it, by a decision too (`ARCHIVE-001`).
- **Reverting.** `DomainPlatform.revert(Works, id, { version, decide })` reads the past state from the aggregate's `History` port (`HISTORY-001`) and records the events `decide` returns, which are folded, checked, stamped and delivered as a command's are. Declare an event for it in the aggregate's `events`, such as a `Reverted` that carries `works.instance`, built with `History.reapply`. It needs a repository that keeps history, which `SqlRepository` does not.

Limits, besides those above:

- `Aggregate.decide(Works, ...)` decides offline as the platform does, but `Aggregate.send` feeds no view and triggers no policy, so an adapter that uses it bypasses them.
- Alchemy's prover can't see the fields of an instance that `created` or `refined` has just made, so it proves no invariant over them, and proves that a creating command keeps the schema for short lists only.
- A view sees an event, not the state, so it never sees a stamp. A decision's `reply` is computed before the stamps are filled.

## In the browser

The kernel, less `./DomainPlatform`, imports only `effect` and effect-ext's `Query` and `Langtag`, so aggregates, `decide`, `send` and transactions across aggregates run in a page or a worker; `tests/browser.test.ts` bundles one for the browser and runs it with web-platform globals alone, and checks that the root barrel carries no Alchemy. `Testing.layer` is a complete in-memory backend there (a client replica's working copy, say). A persistent browser backend fills the same ports: SQLite in WebAssembly through an interactive-transaction adapter, or IndexedDB, whose transactions close when they wait on anything else, through `Transaction.staged`.

## The ports

| Port | Contract |
| --- | --- |
| `Transaction` | `atomically(work)` commits all of `work`'s writes or none; nesting is a savepoint; two writers saving one instance at the same expected version cannot both commit. Backend failures are `TransientFailure`. A backend that cannot honour this does not qualify. |
| `Repository` (one per aggregate, `aggregate.Repository`) | `load(id)` returns the state and version, or `none`, passing them through `Aggregate.scopeLoaded`, so an instance of a tenant-scoped type in another tenant (or with none in scope) fails `CrossTenantAccess` (`TENANT-001`). It decodes what it read with `aggregate.stored` and fails `StoredStateInvalid { aggregate, id, message, cause }` when that fails, never a defect. `save({ id, expected, state, change })` writes the next version (`0n` for a new instance), failing `VersionConflict` when the stored version is not `expected`, and `ConstraintViolated { constraint, table, detail }` when the state breaks another constraint the backend enforces. Both require `InTransaction` (`TX-002`). |
| `History` (one per aggregate, `aggregate.History`; only a backend that keeps versions) | `entries(id, { before, limit })` lists an instance's versions and their changes, newest first; `at(id, version)` returns one with its state, or `none` when it isn't held in full. Both check the tenant with `Aggregate.scopeLoaded` (`TENANT-001`), decode with `aggregate.stored` and require `InTransaction`. |
| `Read.Implementation` (one per read, `read.Implementation`) | `run(params, query, options)` returns the rows of the read's extent that match `query`, sorted and windowed by it, as `Read.evaluate` does. `Read.run` hands it the query `Read.narrow` builds, which already holds the read's own filter for `params` and the tenant scope (`options.tenant`), so it runs that query as given; backend failures are `TransientFailure`. It needs no transaction. `Testing.verifyReads` is its conformance suite. |
| `DomainStore` (experimental; only for [Alchemy Domain models](#alchemy-domain-models-experimental)) | Keeps a **stream** for each instance, view key and decision: `open(address)` reads one to write it or decide on it, holding it until the transaction ends where the database can lock; `head` reads it without; `save` writes its version, snapshot and new entries at the `revision` it was opened at, or fails `VersionConflict`; `confirm(address, revision)` commits only if it is still at that revision (`READ-002`). `receipt` and `recordReceipt` keep each accepted command's result once (`IDEM-002`). All require `InTransaction`. |
| `Outbox` | `record(entry)` stores one command's encoded events in the open transaction. A drain publishes entries in version order per stream; consumers dedupe on `(aggregate, id, version, index)`. |

`@thomasfosterau/effect-domain/Testing` fills them in memory: `Testing.layer` provides `Transaction` and `Outbox` (`Testing.layerStaged` in the staged-batch mode), `Testing.repository(aggregate, { given, givenStored, unique })` provides a repository and its history (`givenStored` seeds instances in their stored JSON form, `unique` names the state fields each simulated unique constraint covers), `Testing.domainStore` provides the `DomainStore`, and `Testing.recorded` reads the outbox. Like a database, the in-memory repository holds each state encoded as JSON and decodes it on load, so a state that doesn't round-trip fails there too.

### Evolving a state schema

Stored instances outlive the code that wrote them, and a repository decodes each one with the aggregate's current schema. Changes every stored instance still satisfies are safe in place: a new optional field, a widened type, a new member of a union. Anything else (a new required field, a narrowed type or literal, a renamed or removed key) needs one of:

- **An upgrade.** Give `Aggregate.make` (or `forRoot`) a `stored` schema: a union of the current state and each older shape transformed into it with `Schema.decodeTo`. Old instances load upgraded, and the next accepted change writes them in the current shape. A repository with its own column codec (`SqlRepository`'s `columns`) takes the same union in that codec instead.
- **A data migration** that rewrites the stored instances before the new code reads them.

An instance that neither decodes fails `StoredStateInvalid`, naming the aggregate, the id and the schema issue, rather than a defect.

### Staged batches

A database without interactive transactions, such as Cloudflare D1 (which effect-biz and effect-auth run on), fills `Transaction` with `Transaction.staged({ backend, journal, commit, attempts })` (`TX-003`). `atomically(work)` runs `work` against committed state with a fresh buffer: the adapter's repositories and outbox `Transaction.stage` version-guarded writes into its `Transaction.makeJournal` journal instead of applying them, and when `work` succeeds `commit` applies the whole batch, in order, or none of it. A nested `atomically` stages into a buffer of its own, joined to the outer one only on success, so it is still a savepoint. A guard that fails at commit (another writer committed first) writes nothing and runs `work` again from its loads, up to `attempts` times (3 by default); a conflict on the last attempt is `TransientFailure`. A failure of `work` itself is never retried.

There is no read-your-writes, except through a hosted [Alchemy Domain model](#alchemy-domain-models-experimental): a load inside the transaction sees committed state, so run two commands on one instance in separate transactions. `send` has returned by the time the batch commits, so a repository reports the constraints it can check against committed state from `save`, where `onConstraint` maps them to typed rejections (`AGG-003`); a violation found only at commit is retried like a conflict, so a concurrent commit's duplicate is reported typed on the retry, and one still found on the last attempt is a defect. `Testing.layerStaged({ attempts })` is the in-memory backend in this mode.

## Adapters

An adapter for another library lives in that library's repository ([ADR-0010](adr/0010-adapters-live-in-their-library-repositories.md)). The kernel's `Sql*` modules stay here because Effect's SQL client ships in `effect` itself, and the Alchemy adapter because Alchemy isn't one of these libraries.

| Package | Fills |
| --- | --- |
| [`@thomasfosterau/effect-drizzle-ext-domain`](https://github.com/thomasfosterau/effect-drizzle-ext/tree/trunk/packages/domain) (effect-drizzle-ext) | `Transaction` over effect-drizzle-ext's `transact` (SAVEPOINT nesting); repositories on version-chain leaves, where `save` appends version N+1 and a moved head or a concurrent writer's `(id, version)` collision is `VersionConflict`, and a named unique, foreign key, check or exclusion violation is `ConstraintViolated`; `Outbox` over effect-drizzle-ext-pg's outbox table. `DomainStore.makeTables` declares `SqlDomainStore`'s tables for drizzle-kit, so a hosted model commits in Drizzle's transaction. |
| [`@thomasfosterau/effect-jsonapi-domain`](https://github.com/thomasfosterau/effect-jsonapi/tree/trunk/packages/domain) (effect-jsonapi) | No port: serves reads as resources, and turns creates, updates, deletes and atomic operations into commands. Given an Alchemy aggregate as `client`, it sends them through the model. |
| [`@thomasfosterau/legation-domain`](https://github.com/thomasfosterau/legation/tree/trunk/packages/domain) (legation) | No port: a command as a legation mutation, decided offline against the replica and again by the server, which sends it through the model when given a `client`. A rejection is permanent; `VersionConflict` and `TransientFailure` are retried. |
| The kernel's `Sql*` modules ([README](../packages/effect-domain/README.md#sql-backend)) | All three over Effect's `SqlClient`, for any Effect SQL driver (PostgreSQL, SQLite in Node or the browser): `Transaction` over `withTransaction` (SAVEPOINT nesting); repositories on application tables, a row per instance whose `version` column guards each write (`INSERT … ON CONFLICT DO NOTHING`, `UPDATE … WHERE version = expected`), with a lost race or taken id as `VersionConflict` and a named constraint violation as `ConstraintViolated`; `Outbox` on an `effect_domain_outbox` table, or as a `PersistedQueue` (`SqlQueueOutbox`) enqueued in the same transaction. Also `SqlIdempotency`, which stores a command's result under its request's key, scoped to the tenant and actor, with a digest of the request, in the same transaction, and replays it for a retry of the same request (`IDEM-001`), and `Reactivity` invalidation of each saved instance at commit. |
| [`@thomasfosterau/effect-domain-alchemy`](../packages/effect-domain-alchemy/README.md) | No port: converts an aggregate, its commands and events into [Alchemy Domain](https://alchemy.run/domain) ones, so Alchemy hosts it and its stories specify it. Each converted command runs `Aggregate.decide`, the same decision `send` makes without a repository; an accepted one records its events and then `<Name>Recorded`, carrying the decided state, which is all the converted `evolve` folds. |

### Planned, in their libraries' repositories

| Package | Fills |
| --- | --- |
| `@thomasfosterau/effect-orm-domain` (effect-orm) | No port yet: stores a `VersionTree` on effect-orm's Postgres dialect (identity and append-only version tables per level, fail-closed current-version views) and writes and reads it with `VersionChain`. |
