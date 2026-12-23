---
"@thomasfosterau/effect-domain": patch
---

`Aggregate.commands` lists a command once when a more specific type overrides its handler. It was listed once per handler, so an adapter registering one entry per command failed on the duplicate name.
