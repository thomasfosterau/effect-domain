---
"@thomasfosterau/effect-domain": patch
---

`Relationship.optional(range, { inverse, id })` declares a to-one relationship whose target may be missing. Its field holds an `Option` of the id, `null` on the wire, and `Ontology.targets` gives no ids when it is none.
