---
"@thomasfosterau/effect-domain": minor
---

Host models written with Alchemy Domain on the kernel's ports (experimental). `@thomasfosterau/effect-domain/DomainPlatform` provides Alchemy's `Platform` over `Transaction`, `Repository` and `Outbox`, so a command, the views it feeds and the policies it triggers commit in one transaction, with each aggregate's state in your own table. It hosts aggregates, decisions, views and policies, and checks invariants and transitions before each save. Sagas, projections, streams and compactions are refused when the model is built.

The new `DomainStore` port keeps what Alchemy stores beside the state. `SqlDomainStore` fills it over Effect's SQL client, and `Testing.domainStore` in memory. `@alchemy.run/domain` is an optional peer, which only `DomainPlatform` imports. Nothing existing changes.
