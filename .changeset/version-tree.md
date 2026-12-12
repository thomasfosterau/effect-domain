---
"@thomasfosterau/effect-domain": minor
---

Add `VersionTree`, the model of a versioned content tree: `VersionTree.define(spec, { columnName })` checks a hierarchy of levels (markers and leaves, keyed leaves, fact-scoped levels) and derives each level's ancestors and the leaves below it, throwing `DeclarationError` at module load for a malformed tree. Its columns are the adapter's own type, which the model never reads. `VersionAction` is the schema of what a version records (`create`, `update`, `delete`). The storage (tables, views and the chain that writes them) is an adapter's: effect-orm's `effect-orm-domain`.
