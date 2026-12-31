# @thomasfosterau/effect-domain-alchemy

Converts `@thomasfosterau/effect-domain` aggregates, commands and events into [Alchemy Domain](https://alchemy.run/domain) (`@alchemy.run/domain`) ones, so the same `decide` is hosted by Alchemy (Cloudflare Durable Objects, Effect Cluster, Rivet or in memory) and specified with its given/when/then stories.

> [!CAUTION]
> Experimental and pre-1.0. Built on `@alchemy.run/domain` 2.0.0-beta.88, whose API may change in any beta.

## Modules

| Import | What it is |
| --- | --- |
| `./AlchemyAggregate` | `make(aggregate, { rejects })`: the aggregate as an Alchemy aggregate class of the same name and id, to list in a `Domain.Model`. Its state is `Option<State>`, `none` until a command creates the instance. |
| `./AlchemyMessage` | `event(schema)`: the Alchemy event class of an event schema, the same one every time. `toAlchemy(schema)` and `toDomain(schema)` convert values between the two classes. |

## How it maps

| effect-domain | Alchemy Domain |
| --- | --- |
| `Aggregate.make` / `Aggregate.forRoot` | `Domain.Aggregate`, with `id` and `Option` of the state schema |
| A command (`Schema.TaggedClass`) | `Domain.Command` with the same tag and fields, targeting the aggregate's id, able to record any of its events |
| An event (`Schema.TaggedClass`) | `Domain.Event` with the same tag and fields |
| A rejection (`Schema.TaggedError`) | The same class, in every command's `rejects`, beside the kernel's errors |
| `Decision.accept(state, events)` | `events`, then `<Name>Recorded { state }` |
| `Decision.unchanged` | No events |
| `Aggregate.send`, returning a `Receipt` | The client's `send`, returning a `Receipt` |

effect-domain decides the next state, while Alchemy folds events into it, so a converted aggregate records one more event after each accepted command: `<Name>Recorded`, carrying the state the handler decided. `evolve` takes the state from it and ignores the other events, which views and policies still receive, typed, as Alchemy event values.

Each converted command runs `Aggregate.decide`, so tenancy, archiving and the audit stamps hold: the commit's time is Alchemy's clock, and the actor and tenant are `Audit.CurrentActor` and `Tenancy.CurrentTenant` when the sender provides them (in a story, `Story.provide`).

The terms the two libraries share, and those they use differently, are in [CONTEXT.md](https://github.com/thomasfosterau/effect-domain/blob/trunk/CONTEXT.md#alchemy-domains-terms).

## Usage

```ts skip-type-checking
import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import * as Effect from "effect/Effect";
import { AlchemyAggregate, AlchemyMessage } from "@thomasfosterau/effect-domain-alchemy";
import { Account, Deposit, Deposited, TooLarge } from "./Account.ts";

export const AlchemyAccount = AlchemyAggregate.make(Account, { rejects: [TooLarge] });
export class Bank extends Domain.Model("Bank", { aggregates: [AlchemyAccount] }) {}

// Send the aggregate's own commands.
export const deposit = Effect.gen(function* () {
  const accounts = yield* AlchemyAccount;
  return yield* accounts.send("a-1", new Deposit({ amount: 30 }));
});

// Specify it with a story.
const a1 = AlchemyAccount.ref("a-1");
Story.make(Bank, {})(
  Story.when(a1, new Deposit({ amount: 30 })),
  Story.then(
    a1,
    new (AlchemyMessage.event(Deposited))({ amount: 30 }),
    new AlchemyAccount.Recorded({ state: { owner: "ada", balance: 30 } }),
  ),
);
```

Commands and events must be `Schema.TaggedClass`es or `Schema.TaggedStruct`s, and the aggregate's id must decode to a string. `rejects` must list a class for every rejection the aggregate's handlers can fail with; a missing one is a type error.

## License

[MIT](LICENSE.md)
