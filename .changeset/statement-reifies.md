---
"@thomasfosterau/effect-domain": minor
---

Add `Statement.reifies(propertyIri)`, a correspondence declaring that a type's instances are statements of a property, and `Statement.typeFor(ontology, propertyIri)`, which finds that type. `Ontology.make` refuses two types reifying one property, `Type.make` a type reifying two or a field reifying at all, and `Statement.check` now fails with the reason `"reified"` for a property statement of a reified property. `Correspondence.Strength` gains `"reifies"`, which encodings never infer from and link with Wikidata's P1687.
