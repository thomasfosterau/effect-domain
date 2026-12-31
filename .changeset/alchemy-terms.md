---
"@thomasfosterau/effect-domain": patch
"@thomasfosterau/effect-domain-alchemy": patch
---

Use Alchemy Domain's terms where the two libraries mean the same thing. `Aggregate.send` replaces `Aggregate.execute` and returns an `Aggregate.Receipt`, formerly `Executed`; a handler's context is `Aggregate.DecideContext`, formerly `HandlerContext`. The old names still work and are deprecated.

The experimental `Reaction` module is now `Policy`, with no alias: `Reaction.on` and `Reaction.run` are `Policy.on` and `Policy.run`, `Reaction.dispatch` is `Policy.send`, the `Dispatch` type is `Policy.Send`, and a step's `executed` is its `receipt`.
