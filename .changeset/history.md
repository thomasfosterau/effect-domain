---
"@thomasfosterau/effect-domain": minor
---

Add `History`: every `Repository.Save` now carries a required `change` (the action, time, actor and the details given with `History.withDetails`), and a backend that keeps versions fills the new `aggregate.History` port, as `Testing.repository` does. `Aggregate.revert` takes an instance back to a past version as a new one, with `History.reapply` building its next state, and `Aggregate.execute` takes `{ expected }`, failing the new `StaleVersion` when the instance has moved on. A missing version fails `VersionNotFound`.

Code that calls a repository's `save` directly must pass a `change`; repositories that keep only the current state need no change.
