---
"@thomasfosterau/effect-domain": minor
---

Map database constraint violations to an aggregate's typed rejections. `Aggregate.onConstraint(name, reject)` declares the rejection for a constraint, which joins `Aggregate.execute`'s error channel; `Repository.save` may now fail with the new `ConstraintViolated { constraint, table, detail }`, and a violation of an undeclared constraint is a defect. `Testing.repository` takes a `unique` option to simulate unique constraints over state fields.
