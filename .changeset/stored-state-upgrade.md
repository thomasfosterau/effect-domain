---
"@thomasfosterau/effect-domain": minor
---

A stored instance that no longer decodes now fails `Repository.load` with the typed `StoredStateInvalid` (`aggregate`, encoded `id`, `message` with the formatted schema issue, `cause` the `SchemaError`) instead of dying, and `Aggregate.execute` surfaces it. `Aggregate.make` and `Aggregate.forRoot` take a `stored` schema, exposed as `aggregate.stored` (default the state schema), that repositories decode with: a union of the current state and older shapes transformed into it upgrades old instances on load, while writes always use the current state. `SqlRepository` reads its default JSON column with it, and its version column too fails `StoredStateInvalid` rather than dying on load.

`Testing.repository` now stores each state encoded as JSON and decodes it with `stored` on load, as a database would, and takes `givenStored` to seed instances in their stored form.

Breaking: `Repository.load`'s error channel adds `StoredStateInvalid`, so a hand-written repository must allow it, and `Aggregate` has a new required `stored` member. A state that doesn't encode to JSON is now a defect on save in `Testing.repository`.
