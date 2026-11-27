---
"@thomasfosterau/effect-domain": minor
---

Declare relationships. `Relationship.one(range, { inverse, id })` and `Relationship.many(...)` are fields of a type that hold target ids, inherited like any field and narrowable to a subtype's range. `Ontology.make` checks them (an unknown range, a widening or plain-field redeclaration, or a clashing inverse is a `DeclarationError`) and adds `relationships(type)`, `inverses(type)` and `targets(instance)`. Targets are checked at commit: `Relationship.rejectOutOfRange(ontology, type)(aggregate)` turns a backend's violation of a relationship's `<domain>.<field>` constraint into the new `RelationshipOutOfRange` rejection, and `Testing.repository` takes an `ontology` option to check targets in memory.
