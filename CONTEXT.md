# effect-domain

The language shared by effect-domain and the libraries it joins: an application's entities are defined once here, and the database, JSON:API and sync layers are encodings of them.

Where [Alchemy Domain](https://alchemy.run/domain) has a word for the same thing, use its word. Where the concepts differ, keep ours and say how under [Alchemy Domain's terms](#alchemy-domains-terms).

## Language

### The model

- **Entity**: The canonical in-memory representation of one domain thing, as the program works with it: an id and a state schema, free of any storage or wire concern. _Avoid_: Model, resource, row, record
- **Aggregate**: One consistency unit: a type hierarchy's entities plus the commands that change them, one instance per id for its whole life. _Avoid_: Actor, document
- **Instance**: One entity value, named by its id and stored at a version.
- **Root type**: The type an aggregate is declared on; the aggregate covers its extent, and a type reaching two roots is assigned to one. _Avoid_: Aggregate type, base type

### Commands

- **Command**: A request to change one instance, as a tagged value; it is **sent** to the instance. _Avoid_: Execute, dispatch, operation, mutation (outside legation)
- **Event**: A fact an accepted command records, in the past tense. _Avoid_: Message, notification
- **Rejection**: A typed reason a handler refuses a command. _Avoid_: Domain error, failure
- **Decide**: What a command's handler does: from the state and the command alone, accept with events or reject. _Avoid_: Execute, apply
- **Decision**: What a handler returns for an accepted command: the next state and its events, or no change.
- **Receipt**: What sending an accepted command returns: the instance's id, state and version, and the events recorded. _Avoid_: Outcome, result, executed command
- **Policy**: Standing rules of the form "when this event is recorded, send that command", run in the transaction of the command that started them. _Avoid_: Reaction (for the rules as a whole), subscriber, saga
- **Reaction**: One rule of a **Policy**, or the commands it sends for one event. _Avoid_: Trigger, listener

### Types

- **Ontology**: The application's declared hierarchy of types and the relationships between them: a well-defined subset, not free-form. _Avoid_: Schema, taxonomy
- **Type**: A class of entities in the ontology, the same notion as an RDF class. _Avoid_: Kind, level, resource type
- **Supertype**: A type another type specialises; a type may have several. _Avoid_: Parent level, base
- **Instance type**: The one most specific type an instance currently has; any type in the ontology can be one. _Avoid_: Concrete type, leaf, abstract type
- **Extent**: The instances of a type together with those of all its subtypes; what a type's collection lists. _Avoid_: Subtree, family
- **Refinement**: An instance taking a subtype of its instance type while keeping its id and history; it never moves up or sideways. _Avoid_: Migration, cast, generalisation

### Relationships

- **Relationship**: A named, declared property linking an instance (its subject) to other instances, with a domain type, a range type and a cardinality. _Avoid_: Association, link, edge (outside legation), foreign key
- **Domain** (of a relationship): The type whose extent may be a relationship's subject. _Avoid_: Source
- **Range** (of a relationship): The type whose extent a relationship's targets must belong to. _Avoid_: Target type
- **Inverse**: The same relationship read from its targets back to its subject; named, never stored. _Avoid_: Back-reference, reverse relation
- **Reified relationship**: A relationship that has facts of its own (a start date, a role), modelled as an instance of its own type with relationships to each end. _Avoid_: Join table, through model, pivot

### Open data

- **Declared field**: A field an instance has because its type declares it, typed and decided by commands. _Avoid_: Column, attribute
- **Field role**: A fact about a declared field that every encoding honours: kernel-managed (set at commit, never in a payload), sensitive (never leaves the server) or write-once. _Avoid_: Variant, visibility, column flag
- **Open statement**: A property and value attached to an instance beyond its declared fields, as imported (from Wikidata, say), carried but never interpreted by the domain. _Avoid_: Extra field, custom field, metadata
- **Correspondence**: A declared link from an app's type, field or relationship to a term of a published ontology, with a strength: equivalent, narrower or close. _Avoid_: Mapping, alignment, sameAs
- **Asserted class**: A class an imported source states an instance belongs to, kept as an open statement; never its instance type. _Avoid_: Secondary type

### Statements

- **Statement**: One fact about an instance: a subject, a property, a value, a rank and an optional EDTF time, held in exactly one place on the path from open statement to typed relator type. _Avoid_: Claim, triple (outside the RDF encoding), assertion
- **Property statement**: A statement whose property is a governed declaration (datatype, domain, range) but has no type of its own; an instance of the generic statement type. _Avoid_: Generic claim, key-value pair
- **Typed relator type**: A reified relationship whose instances are statements of one property, with fields and constraints of their own. _Avoid_: Typed claim, relator table
- **Rank**: How a statement stands among its property's statements on one subject: preferred, normal or deprecated; readers wanting one value take the best-ranked. Never a review state. _Avoid_: Status, priority, confidence
- **Promotion**: Moving a property up the path, from open statement to property statement to typed relator type, keeping each statement's id and history. _Avoid_: Migration, upgrade
- **Certainty**: An editorial judgement of how sure a statement is, distinct from its rank and from **Extraction confidence**. _Avoid_: Confidence
- **Extraction confidence**: A model's score for an extracted statement, which gates its publication. _Avoid_: Certainty, probability

### Traits and locales

- **Trait**: A declaration of fields, relationships, commands and reads that a type includes, shipped by a library or an app; never a type, so it has no instances. _Avoid_: Mixin, capability, abstract type
- **Translatable field**: A declared field held once per locale rather than once per instance. _Avoid_: Localised column, i18n field
- **Shared field**: A declared field held once for every locale of an instance.
- **Locale facet**: An instance's translatable fields in one locale, with that locale's lineage. _Avoid_: Translation row, locale level (outside the table encoding)
- **Lineage**: The source locale, the source's revision (a count of that locale's writes) and the method (human or machine) a locale facet records. _Avoid_: Provenance

### Encodings

- **Encoding**: A mapping of an entity to and from one external form (a table row, a JSON:API resource object); never a second definition of the entity. _Avoid_: Model, schema (for the external form)
- **Table encoding**: The encoding of an entity as rows of the application's database tables. _Avoid_: Drizzle model, table schema
- **Resource encoding**: The encoding of an entity as a JSON:API resource: its type, attributes and relationships. _Avoid_: Resource model, API model
- **RDF encoding**: The encoding of an entity as RDF: its types as classes and its fields as properties of one subject.

### Reads

- **Read**: A declared, persistence-neutral way to fetch instances of a type's extent: its parameters, result schema, computed fields and the `Query` it accepts. _Avoid_: Repository method, view, endpoint
- **Read implementation**: The code that answers a **Read** for one backend (in memory, SQL, a legation replica); every one agrees with the in-memory implementation derived from the declaration. _Avoid_: Resolver, handler (outside HTTP)
- **Computed field**: A field of a **Read**'s result defined by a pure function of the instance's state, never stored or decided. _Avoid_: Virtual column, derived attribute
- **Query**: effect-ext's filter, sort and window as data (an `Expr` tree): the one filter language, which a **Read** accepts and each **Read implementation** compiles. _Avoid_: Criteria, filter grammar, predicate (outside legation)

### Enhancement

- **Enhancement tier**: How far an app is enhanced beyond plain REST, set once for the whole app: REST, cached, live or offline-first. _Avoid_: Mode, level, sync tier

## Relationships

- An **Aggregate** covers one hierarchy of **Types**; each of its **Instances** has an **Instance type** within it.
- A **Type** has zero or more **Supertypes**; the **Ontology** is a directed acyclic graph, not a tree.
- A **Relationship** belongs to its subject: it is one of the subject's declared fields, holding target ids, and its **Inverse** is derived by each encoding.
- An **Instance** has any number of **Open statements**, including **Asserted classes** that may contradict the **Ontology**.
- A **Statement** lives in one place only: a declared field or **Typed relator type**, a **Property statement**, or an **Open statement**; **Promotion** moves it up that path and never leaves a copy behind.
- An **Instance** has exactly one **Instance type**; several types on one instance are expressed as a type with several **Supertypes**, never as multiple typing.
- An **Instance** is also an instance of every **Supertype** of its **Instance type**, so a supertype's address for it redirects to its **Instance type**'s.
- An **Entity** has at most one **Table encoding**, **Resource encoding** and **RDF encoding** each.
- An **Encoding** is derived from its **Entity** by default and overridden only where the external form differs.
- A **Type** includes any number of **Traits**; a trait's commands join the type's own **Aggregate**.
- An **Instance**'s **Locale facets** share its version: a write to any locale appends one version of the whole instance.
- A **Read** on a **Type** is the composition of the **Reads** on its **Supertypes** with its own declared fields, keyed by id.

## Alchemy Domain's terms

Aggregate, instance, command, event, rejection, decide, receipt, send, version and handler mean the same in both. These differ:

| Alchemy Domain | Here |
| --- | --- |
| **Policy** reacts after the event commits, at least once, and handles every rejection itself | A **Policy** runs inside the open transaction, so a rejection rolls back the command that caused it |
| **Decision** (`Domain.Decision`) is a command decided across several aggregates at once | Several commands in one `Transaction.atomically`; a **Decision** is what one handler returns, as Alchemy's `Aggregate.Decision` type is |
| **Saga** is a durable process of separately committed steps, undone by compensations | No equivalent; never call one transaction a saga |
| **Query** is a declared question across keys, with a handler that answers it | A **Read** and its **Read implementation**; **Query** is effect-ext's filter, sort and window |
| **View** and **Projection** fold events into a read model | No equivalent: the database holds the state, and a **Read** fetches it |
| **Version** counts an instance's events, from 1 | A **Version** counts accepted changes, from 0 |
| **Envelope** wraps each event with its stream, sequence and time | An outbox entry holds all of one command's events, with the aggregate, id and version |
| **Commit** is a stream and the version a command left it at | A commit is the time, actor and tenant a command is stamped with |
| No equivalent: a stream only grows | A **Revert** takes an instance back to a past version by recording new events |
| **Relation** is a rule that holds between instances | A **Relationship** is a field that links them |
| **UnexpectedVersion** refuses an import made against another version | `StaleVersion` refuses a command, and `VersionConflict` a save that lost a race |

The kernel also hosts models declared with Alchemy Domain itself ([ADR-0016](docs/adr/0016-aggregates-are-alchemy-domains-hosted-on-our-ports.md)). In such a model **Decision**, **View**, **Version** and **Envelope** have Alchemy's meaning, and a **Policy** runs inside the open transaction, as here. Two words are for hosting them:

- **Platform**: What hosts an Alchemy Domain model: the kernel's runs a command, the views it feeds and the policies it triggers in one transaction. _Avoid_: Host, runtime, backend
- **Stream**: What the platform keeps for one instance, view key or decision beside the application's tables: its event count, entries and receipts. _Avoid_: Log, journal

## Example dialogue

> **Dev:** "The `articles` resource has a `slug` attribute the entity doesn't. Do I add it to the resource?"
>
> **Domain expert:** "If the program needs the slug, it belongs on the **Entity**, and the **Resource encoding** picks it up. A field only the wire has is an override on the encoding, never a second definition."

## Flagged ambiguities

- "level", "leaf" and "marker" (effect-drizzle-ext's tree) name the table encoding of **Type** and **Instance type**. Resolved: the domain says type; the tree's words stay in the table encoding, and there is no abstract type: every type can be an instance type.
- "at most one concrete type" was read as allowing an instance with only a general type. Resolved: every type is instantiable, so every instance has exactly one **Instance type**, however general.

- "model" meant the `Resource.make` definition in the apps and the aggregate state in the kernel. Resolved: the **Entity** is the model; a resource is one of its **Encodings**.
- "filter grammar" named both effect-jsonapi's `Filter.Ast` and legation's `Predicate`. Resolved: the domain's filter language is **Query**; both are translation targets for now and are expected to give way to it.
