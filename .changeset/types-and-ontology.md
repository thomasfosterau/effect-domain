---
"@thomasfosterau/effect-domain": minor
---

Declare types and an ontology. `Type.make(name, { supertypes, fields })` declares a type that inherits its supertypes' fields (several supertypes form a DAG; a redeclared field must narrow); `Ontology.make(types)` gives each type's extent and the schema of an instance anywhere in it, to use as an aggregate's state. `Type.refine` moves an instance down to a subtype, failing the new `InvalidRefinement` otherwise, and the new `OpenStatement` module holds the open statements an instance carries beside its declared fields. Malformed declarations throw the new `DeclarationError`.
