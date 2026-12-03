# packages/effect-domain-alchemy — `@thomasfosterau/effect-domain-alchemy`

Converts the kernel's aggregates, commands and events into [Alchemy Domain](https://alchemy.run/domain) (`@alchemy.run/domain`) ones. Invariant IDs are defined in [docs/SECURITY.md](../../docs/SECURITY.md#invariant-ids).

## Boundary

- May import the kernel (`@thomasfosterau/effect-domain`, a peer), `effect` and `@alchemy.run/domain`'s public modules (a peer pinned to one beta, since its API moves between betas). Never `alchemy` itself, a platform (`./Cloudflare`, `./EffectCluster`, `./Rivet`) or `@alchemy.run/domain/internal`.
- It fills no port: Alchemy hosts the state, so nothing here touches `Transaction`, `Repository` or `Outbox`.

## Invariants

- **A converted command decides through `Aggregate.decide`**, never a handler directly, so the tenant and archive checks and the commit stamps hold on Alchemy too (`TENANT-001`, `ARCHIVE-001`, `STAMP-001`). The commit's time is Alchemy's `now`; its actor and tenant come from `Audit.CurrentActor` and `Tenancy.CurrentTenant`.
- **State is what the handler decided.** An accepted command records its own events, then `<Name>Recorded` with the decided state; `evolve` takes state only from `Recorded` and leaves it for every other event. `Unchanged` and a rejection record nothing (`AGG-002`).
- **One Alchemy event class per event schema** (`AlchemyMessage.event` memoizes), since an Alchemy model rejects two classes with one tag.
- **Every converted command declares the kernel's rejections** (`KernelRejection`) beside the aggregate's own, so Alchemy returns them as rejections rather than dying on an undeclared one.

## Tests

- `tests/AlchemyAggregate.test.ts` runs converted aggregates in Alchemy's stories (`@alchemy.run/domain/Story`), in memory.
- Type assertions in `src/` are relaxed in `vite.config.ts` and each carries a `SAFETY:` comment; add one with every new assertion.
