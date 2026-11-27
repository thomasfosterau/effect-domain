# Security Policy

## Reporting a vulnerability

Please report security vulnerabilities privately via GitHub's [**Report a vulnerability**](https://github.com/thomasfosterau/effect-domain/security/advisories/new) button (Security → Advisories), **not** through public issues.

You can expect an initial response within a few days. Please include a description, reproduction steps, and the affected version.

## Supply chain

- Publishing is npm trusted publishing (OIDC) from the protected `release` environment, which needs the owner's approval; only that job holds `id-token: write`. See [PUBLISHING.md](PUBLISHING.md).
- Release jobs install with `--ignore-scripts` and run only the workspace's own `prepare`; CI runs only the install scripts `allowBuilds` names.
- Actions are pinned by exact tag and locked to commits by `.github/workflows/actions.lock`. Workflows default to `permissions: {}`, and CI holds no secret, so Dependabot PRs run it safely.
- `minimumReleaseAge` holds new third-party versions for 24 hours; Dependabot's cooldown is 1 day.

## Invariant IDs

Code comments, tests and the agent guidance cite these IDs. Paths are under `packages/effect-domain/`.

| ID | Rule | Enforced by |
| --- | --- | --- |
| `TX-001` | A transaction is all or nothing. If the work given to `Transaction.atomically` succeeds, every repository and outbox write in it commits; if it fails, dies or is interrupted, none does. A nested `atomically` is a savepoint: its failure undoes only its own writes. | The `Transaction` contract in `src/Transaction.ts`; `Testing.layer` in `src/Testing.ts`; `tests/Aggregate.test.ts` ("Transaction.atomically"); drizzle-pg's `src/Transaction.ts` and its integration suite ("rolls a nested atomically back …") |
| `TX-002` | Repository and outbox operations run only inside a transaction: each requires `InTransaction`, which only `atomically` provides, so a write outside one fails to type-check. | `src/Repository.ts`, `src/Outbox.ts`; `tests/Aggregate.types.ts` |
| `AGG-001` | A save is checked against the version the decision was made on. Two writers deciding on the same version cannot both commit; the loser fails `VersionConflict` and nothing it wrote survives (`TX-001`). | `Aggregate.execute` in `src/Aggregate.ts` (the expected version is the loaded one); the `Repository` contract; `Testing.repository`; `tests/Aggregate.test.ts` ("fails VersionConflict when the stored version moved"); drizzle-pg's `src/ChainRepository.ts` and its integration suite ("the concurrent-writer race") |
| `AGG-002` | Events are recorded in the same transaction as the state they explain, and only for an accepted change: a rejection, a conflict or an `Unchanged` decision records nothing. | `Aggregate.execute`; `tests/Aggregate.test.ts` ("fails with the handler's rejection and writes nothing", "writes no version and records nothing …") |
| `AGG-003` | A save that breaks a database constraint fails with the rejection the aggregate declares for that constraint, in `execute`'s typed error channel; a violation of an undeclared constraint is a defect, never silently accepted. Either way nothing the command wrote survives (`TX-001`). | `Aggregate.onConstraint` and `Aggregate.execute` in `src/Aggregate.ts`; `ConstraintViolated` in `src/Errors.ts`; the `Repository` contract; `Testing.repository`'s `unique`; `tests/Aggregate.test.ts` ("execute with a constraint"); drizzle-pg's `src/ChainRepository.ts`, `tests/ports.test.ts` and its integration suite ("fails with the rejection the aggregate declares …") |
| `AGG-004` | Every type of an ontology belongs to at most one aggregate, so one instance is never two consistency units: a type reaching two aggregate roots belongs to the one it is assigned to (or its assigned supertypes agree on), and an unassigned one, a root inside another root's extent, or a command declared on a type outside the aggregate fails at declaration with `DeclarationError`. A rooted aggregate stores only its members, and a command runs only the handler declared nearest the instance type, failing `CommandNotApplicable` when none applies. | `Aggregate.partition`, `Aggregate.forRoot` and `execute`'s dispatch in `src/Aggregate.ts`; `CommandNotApplicable` in `src/Errors.ts`; `tests/Aggregate.roots.test.ts`, `tests/Aggregate.roots.types.ts` |
| `TYPE-001` | Refinement moves an instance only downward: to a strict subtype of its instance type, never up, sideways or to the same type, and only to a valid instance of the new type. An invalid refinement is a typed rejection, so the command writes nothing (`AGG-002`). | `Type.refine` in `src/Type.ts`; `InvalidRefinement` in `src/Errors.ts`; `tests/Type.test.ts` ("Type.refine", "rejects refining upward and writes nothing") |
| `TYPE-002` | A type keeps every field its supertypes declare, and a field it declares again narrows the inherited one. A field two supertypes declare with different schemas, a supertype cycle, a duplicate type name or a supertype missing from the ontology fails at declaration with `DeclarationError`. | `Type.make` in `src/Type.ts` (the narrowing is checked by the compiler); `Ontology.make` in `src/Ontology.ts`; `tests/Type.test.ts`, `tests/Ontology.test.ts`, `tests/Type.types.ts` |
| `TYPE-003` | A correspondence names an absolute IRI, and a type or field names each IRI once, with one strength; a malformed declaration fails at declaration with `DeclarationError`. Only equivalent and narrower correspondences are emitted as classes an instance belongs to; a close one never is. | `Type.make` in `src/Type.ts`; `Correspondence.classesOf` in `src/Correspondence.ts`; `tests/Correspondence.test.ts`, `tests/Correspondence.types.ts` |
