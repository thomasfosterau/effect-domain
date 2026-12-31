# Moving onto Alchemy Domain

The plan for [ADR-0016](adr/0016-aggregates-are-alchemy-domains-hosted-on-our-ports.md). Delete this file when the last step lands.

The new modules are added beside the old ones and marked experimental, so `trunk` stays releasable and no application has to move on a fixed date. The old API is removed last.

## What has been shown

Two throwaway trials on `@alchemy.run/domain` 2.0.0-beta.88 and PostgreSQL 16:

- Unchanged Alchemy code gave the same balances on our platform and on Alchemy's in-memory one, including a `Domain.Decision` across two accounts, with a rejected send rolling back everything in its transaction.
- The website example's works, declared as a `Domain.Aggregate` over the ontology, passed the example's existing 12 tests under the published adapters, unmodified. With a platform on the kernel's ports and the JSON:API writes sent through Alchemy's client, a policy and a view ran in the request's Drizzle transaction and rolled back with it.

Not tried: SQLite in Node, tenancy and audit stamps, archiving, history and revert, locales, traits, after-commit policies, sagas, schedules, projections, streams and live reads.

## Steps

### 1. Settle what could still stop this (done)

Three trials on `@alchemy.run/domain` 2.0.0-beta.88. None stops the move.

- **Staged batches (Cloudflare D1): works.** On a local D1 (workerd), a policy changed the instance that triggered it and both writes went in one batch, a broken policy wrote nothing, several sends read each other's writes, and concurrent transfers kept their total by retrying. It needs two things from step 2:
  - the platform wraps the `Transaction` it is given, to keep the transaction's working copies and drop a failed savepoint's;
  - the storage ports can confirm that an instance is still at the version it was read at. Without that check, two decisions that each read what the other wrote both committed.

  A constraint found broken only at commit still can't become a typed rejection, as today.

- **The browser: no real cost, with one rule.** A small aggregate that decides offline is 38.9 KB gzipped with Alchemy and 38.6 KB with today's kernel. `Domain.Model` takes it to 125 KB, and destructuring `Domain` to 164 KB, so a model is declared in a server-only file and `Domain` is used as `Domain.Aggregate`. A bundle-size test holds the kernel's own modules to this.
- **Handlers the prover can read: found.** It reads handler helpers from another file, and `Type.patch`, when a helper takes the names of the types it accepts, not the `Type` values, and the kernel's errors are exported `Domain.Rejection` classes. `Type.refine` was not tried in this form; the trial built the refined instance as a literal. A rule that depends on a list is checked only for lists of up to two items.

### 2. The platform (done)

In the kernel: the platform over `Transaction`, `Repository` and `Outbox`, and a new port for what Alchemy stores beside the state (each instance's event count, its events, command receipts and view snapshots), filled in memory and over Effect's SQL client.

- Aggregates, `Domain.Decision`, views and policies, delivered inside the transaction, on interactive and staged backends.
- A decision's reads confirmed at commit: an instance it read but did not write must be unchanged, by a lock where the database has one and a version check where it does not.
- Invariants and transitions, declared in Alchemy's own fields and checked before each save.
- One contract suite of Alchemy models, run on Alchemy's in-memory platform and on ours over SQLite, PostgreSQL and the staged in-memory backend.
- Every part of `Platform` not yet supported fails when the model is built, never at the first call.

The [guide](README.md#alchemy-domain-models-experimental) describes it, with its limits. What building it settled or showed:

- `@alchemy.run/domain` is an optional peer until step 6, so an application that hosts no Alchemy model doesn't install it.
- Alchemy does not tell a platform which commands are scheduled, or that a model is imported to or rewritten, so those three fail at the first call.
- A model's own invariants, over every instance, can't be checked on a save. Only Alchemy's prover and stories check them.
- A view added to a model with recorded events is refused. Filling it from history has to come before an application can add one to a live model, so before step 5.
- Command ids were not scoped to a tenant or actor, as `SqlIdempotency`'s keys are. Step 3 scopes them.

### 3. The ontology (done)

- A root type's extent as an aggregate's state, with handlers for a type and its subtypes that name the types they accept, checked against the ontology at module load, and the view the adapters take.
- Traits, whose commands and events join the aggregate's.
- Stamps, tenancy and archiving, applied by the platform after the events are folded and before the save, with invariants checked on the stamped state.
- History and `revert`. A revert has no Alchemy equivalent, so it needs a design of its own.
- The kernel's errors as Alchemy rejections, keeping their tags.

The [guide](README.md#an-ontology-as-an-alchemy-aggregate) describes it, with its limits. What building it settled or showed:

- A revert records events that the application declares, and is folded, checked and delivered as a decision's events are. It reads the past state from the `History` port, so the model stays plain Alchemy and names no history.
- A handler names its types as strings, and `DomainOntology.aggregate` checks the names. With them, Alchemy's prover proves that commands on an existing instance keep the schema and the rules. It proves nothing about the fields of an instance just created or refined.
- Archive commands can't be one shared class, as `Archive.Archive` is, since Alchemy's API gives a command to one aggregate. Each aggregate declares its own.
- A platform's refusals (another tenant, an archived instance, a stale version) have no typed channel unless the command declares them. Undeclared, they are defects.
- View keys are not scoped to a tenant. The adapters must check it when they serve one, in step 4.
- `DomainOntology.aggregate` gives the adapters the rooted aggregate they take today, so they compile unchanged. Until step 4 their writes still skip policies and views.
- Every adapter's peer range is `^0.2.0`. The release that carries these modules is 0.3.0, so each adapter must widen its range before an application can install both.
- Locales were not tried on an Alchemy aggregate.

### 4. The adapters

Each in its own library's repository, released after the kernel has step 3:

- effect-drizzle-ext: the new storage port over Drizzle. Its repositories don't change.
- effect-jsonapi: writes sent through the Alchemy client. Today it calls the kernel directly, which would skip policies and views.
- legation: the same on the server, with the client deciding through Alchemy's `predict`.
- effect-rdf: nothing expected, since it reads types.

`examples/website` rejoins the workspace here and moves first, as the proof that the adapters fit together.

### 5. The applications

A guide with before and after code, then pulpit, effect-auth, effect-biz, effect-connect and effect-orm, each when it suits. Stored instances keep their tables: the first command on one starts its event count.

### 6. Remove the old API

Once a code search finds no user: `Aggregate.make`, `Aggregate.forRoot`, `Decision`, `Policy.on` and `effect-domain-alchemy`, in one breaking release. `@alchemy.run/domain` then becomes a required peer.

### Later

After-commit policies, schedules, sagas, projections and streams, each when an application needs it. `Outbox` and Effect's workflow engine are the likely bases.

## Choices to make in review

1. **A broken invariant** is a defect, as proposed, or a typed rejection. A defect fits: `decide` should have refused the command, so it is a bug, and Alchemy's clients have no typed channel for it.
2. **Stored data that already breaks a rule**: refuse every command until one repairs it, as proposed, or refuse only a command that newly breaks it. The strict form is simpler to reason about, but one bad row blocks its instance.
3. **What applications import**: `Domain` from `@alchemy.run/domain` directly, as proposed, or re-exported from effect-domain. Importing it directly keeps the code identical to Alchemy's and its documentation accurate.
