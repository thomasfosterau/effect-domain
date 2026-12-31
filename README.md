# effect-domain

Domain-driven design on [Effect](https://effect.website): aggregates whose commands are decided by pure Effects and committed through an all-or-nothing transaction onto tables the application defines. The database is the source of truth; events are an outbox by-product. The kernel imports only `effect` and effect-ext's `Query` and `Langtag` (a few optional modules aside, which host Alchemy Domain models), so the same `decide` runs offline in the browser and again on the server.

> [!CAUTION]
> Experimental and pre-1.0, largely written with Claude Code. The API may change in any release.

## Inspiration

effect-domain is inspired by [Alchemy](https://alchemy.run/)'s Domain library ([`@alchemy.run/domain`](https://www.npmjs.com/package/@alchemy.run/domain)). It borrows Domain's vocabulary and model shape (commands, events and typed rejections decided by pure functions) and its given/when/then style of testing over an in-memory host. It differs where the applications it serves need something else: the consistency boundary is a transaction on the application's own database rather than a single-writer actor, so several commands on several aggregates can commit together; state lives in tables the application defines; and nothing but the optional `./DomainPlatform`, `./DomainOntology`, `./DomainTrait` and `./DomainErrors` depends on Alchemy. Those modules, which are experimental, host models written with `@alchemy.run/domain` itself in the same transactions ([guide](docs/README.md#alchemy-domain-models-experimental)); the library is [moving onto it](docs/alchemy-migration.md).

## Install

```bash
pnpm add @thomasfosterau/effect-domain effect
```

Node.js 22 or newer.

## Example

```ts
import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

class MemberAdded extends Schema.TaggedClass<MemberAdded>()("MemberAdded", {
  userId: Schema.String,
}) {}
class AddMember extends Schema.TaggedClass<AddMember>()("AddMember", { userId: Schema.String }) {}
class AlreadyMember extends Schema.TaggedError<AlreadyMember>()("AlreadyMember", {
  userId: Schema.String,
}) {}

const SharedList = Aggregate.make("SharedList", {
  id: Schema.String,
  state: Schema.Struct({ members: Schema.Array(Schema.String) }),
  events: [MemberAdded],
}).handles(AddMember, (state, { userId }) =>
  state.members.includes(userId)
    ? Effect.fail(new AlreadyMember({ userId }))
    : Effect.succeed(
        Decision.accept({ members: [...state.members, userId] }, [new MemberAdded({ userId })]),
      ),
);

// One command per transaction, or a whole JSON:API atomic request in one.
const program = Transaction.atomically(
  Aggregate.send(SharedList, "l-1", new AddMember({ userId: "u-2" })),
);
```

Provide `Transaction`, `Outbox` and `SharedList.Repository` from an adapter, or from `@thomasfosterau/effect-domain/Testing` in tests.

## Packages

| Package | What it is |
| --- | --- |
| [`@thomasfosterau/effect-domain`](packages/effect-domain/README.md) | The kernel: aggregates, decisions, the `Transaction`, `Repository` and `Outbox` ports, the ports over Effect's own SQL client for any Effect SQL driver (`SqlTransaction`, `SqlRepository`, `SqlOutbox`, …), and an in-memory backend (`./Testing`). |
| [`@thomasfosterau/effect-domain-alchemy`](packages/effect-domain-alchemy/README.md) | Converts aggregates, commands and events into Alchemy Domain (`@alchemy.run/domain`) ones, to host them on Alchemy and specify them with its stories. |

Adapters for other libraries live in that library's repository, beside its own packages ([ADR-0010](docs/adr/0010-adapters-live-in-their-library-repositories.md)): the PostgreSQL ports over effect-drizzle-ext are [`@thomasfosterau/effect-drizzle-ext-domain`](https://github.com/thomasfosterau/effect-drizzle-ext/tree/trunk/packages/domain) in effect-drizzle-ext, `-jsonapi` (commands and atomic operations from effect-jsonapi endpoints) in effect-jsonapi, `-legation` (commands as legation mutations) in legation, and the RDF adapter in effect-rdf. Each library's own packages never depend on effect-domain; only its adapter package does. See [docs/](docs/README.md).

[`examples/website`](examples/website/README.md) puts four of these adapters over one domain: PostgreSQL tables, a JSON:API, a sync engine and linked data.

## Documentation

- [docs/](docs/README.md): the model, each port's contract, and the adapter plan. Each export's doc comment is its reference.
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md): workflow, toolchain, coding guidelines, gates.
- [docs/PUBLISHING.md](docs/PUBLISHING.md) and [docs/SECURITY.md](docs/SECURITY.md): releases, vulnerability reports, invariant IDs.

## License

[MIT](LICENSE.md)
