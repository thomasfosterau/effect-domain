---
"@thomasfosterau/effect-domain": patch
---

`Aggregate.execute` builds each aggregate's event codec once instead of on every accepted command, so encoding the outbox entry no longer recompiles the encoder.
