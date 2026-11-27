---
"@thomasfosterau/effect-domain": minor
---

Declare correspondences to published ontologies. The new `Correspondence` module builds `equivalent`, `narrower` and `close` correspondences to an IRI; a type takes them as `Type.make`'s `correspondences` (now also on `Type.correspondences`) and a field or relationship as `Correspondence.annotate` on its schema. `Correspondence.classesOf(type)` lists the published classes an instance belongs to (equivalent and narrower terms of the type and its supertypes, never close ones), `Correspondence.fields(type)` each field's correspondences, and `Correspondence.predicate` the OWL, RDFS or SKOS term for each. `Type.make` throws `DeclarationError` for a malformed IRI or one named twice on a term.
