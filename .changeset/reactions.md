---
"@thomasfosterau/effect-domain": minor
---

Experimental `Reaction` module: declare a saga as "when this event is recorded, run that command" and run it in one transaction. `Reaction.on(aggregate, Event, react)` starts a policy and `.on` adds to it; `react` returns the commands to run next, each a `Reaction.dispatch(aggregate, id, command)`. `Reaction.run(policy, dispatch)` runs the first command and every reaction to its events, depth first, inside the caller's transaction, with every reaction's rejections in its error channel, and fails `ReactionDepthExceeded` past `maxDepth` (16 by default). The API may change in any release.
