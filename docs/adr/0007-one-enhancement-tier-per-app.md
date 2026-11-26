# One enhancement tier per app

An app runs at one enhancement tier for all its types: REST (the JSON:API server, commands through `Aggregate.execute`, reads by their SQL implementation), cached (a typed JSON:API client with an HTTP cache), live (a legation sync server streaming row patches for subscribed reads) or offline-first (the same `decide` run on the client against the replica and replayed on the server). Each tier only adds layers: the entity, its reads and its commands are the same declarations at every tier, so moving an app up a tier changes its wiring, never its domain.

We considered choosing the tier per type, so a rarely edited taxonomy could stay cached while edited types went offline-first; it was rejected as more to reason about than the apps need, since each app can migrate in one move.

## Consequences

Each adapter must work over every type an app declares, not a chosen few, and an app's tier is set once where its layers are composed.
