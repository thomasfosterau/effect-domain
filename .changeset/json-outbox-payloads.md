---
"@thomasfosterau/effect-domain": minor
---

`Aggregate.execute` now records each event's JSON encoding (`Schema.toCodecJson` of the aggregate's event schemas), so an `Outbox.Event`'s `payload` is always a JSON value: a `bigint` field is recorded as a string and a `Date` as an ISO string, where before they reached the outbox unencoded and a JSON outbox died on them. An event schema no longer has to encode to a JSON value.
