---
"@thomasfosterau/effect-domain": minor
---

`Aggregate.decide` decides one command against an instance's state without a repository, outbox or transaction: the handler `execute` runs, behind the same tenant and archive checks, with the accepted state stamped for a given `Aggregate.Commit`. `Aggregate.currentCommit` reads that commit from the clock, the current actor and the current tenant. `execute` now loads, decides through `decide`, and saves.
