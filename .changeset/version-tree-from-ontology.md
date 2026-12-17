---
"@thomasfosterau/effect-domain": minor
---

`VersionTree.fromOntology` derives a version tree from an `Ontology`: every type becomes a leaf level under its first supertype (or the one `parent` names), and the fields a type inherits through its other supertypes are held at its own level, so each field is stored once on every path. `columns` maps each level's fields to the adapter's columns; `keyed` and `factScoped` pass through to `define`.
