---
"@thomasfosterau/effect-domain": minor
---

Add a staged-batch `Transaction` mode for databases without interactive transactions, such as Cloudflare D1. `Transaction.staged({ backend, journal, commit, attempts })` builds the port: inside `atomically` an adapter's repositories and outbox `Transaction.stage` version-guarded writes into a `Transaction.makeJournal` journal, the batch commits in one `commit` once the work succeeds, and a commit conflict re-runs the work from its loads up to `attempts` times before failing `TransientFailure`. Nested transactions stay savepoints. `Testing.layerStaged` runs the in-memory backend in this mode, and `Testing.MemoryBackend` gains `write`, through which in-memory repositories apply or stage their writes.
