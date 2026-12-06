---
"@thomasfosterau/effect-domain": minor
---

Add reads. The new `Read` module declares a read of a type's extent (`Read.make(name, { ontology, type, parameters, computed, supertypes }).where(filter)`): rows of each instance's id, instance type, declared and inherited fields and computed fields, filtered, sorted and windowed by effect-ext's `Query`, with `Query.exists` over every relationship and inverse. A read extending supertype reads takes their computed fields, parameters and filters, and `Trait.make` takes `computed` fields that join every read of an including type. `Read.evaluate` is the in-memory implementation; a backend provides `read.Implementation` and `Read.run` answers through it. `Testing.reads` implements a read over the in-memory repositories, and `Testing.readConformance` with `Testing.verifyReads` is the suite every backend's implementation passes.

The kernel now depends on `@thomasfosterau/effect-ext` for `Query`, so its `effect` peer is `^4.2.0`.
