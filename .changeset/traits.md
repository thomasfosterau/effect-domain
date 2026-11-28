---
"@thomasfosterau/effect-domain": minor
---

Add traits. The new `Trait` module declares fields and the commands that change them (`Trait.make(name, { fields, events }).handles(Command, decide)`), and `Type.make` takes `traits` to include them: the type gains the trait's fields as its own, its subtypes inherit the trait, and an aggregate declared with `Aggregate.forRoot` handles the trait's commands for every member that includes it, a type's own handler winning over its trait's. A trait's handler changes only the trait's fields. `Type.make` throws `DeclarationError` when one field would come from two traits, a trait and the type, or a trait and a supertype with a different schema. `Type` gains a `traits` property, and `Aggregate.CommandOf` and `RejectionOf` now read a rooted aggregate's commands exactly.
