# An aggregate is declared on a root type

Each aggregate is declared on one root type and covers that type's extent. A type whose supertypes reach two aggregates' roots is allowed, and is placed in exactly one of them by declaration; its other supertypes contribute fields, relationships and reads but not commands. Commands are declared on a type and inherited down its extent; when one arrives, the handler on the type nearest the instance type wins, so a subtype can override what it inherits. Refinement is a command of the aggregate.

A careful ontology makes the cross-root case rare: where one word names both a work and its occurrence, as a seminar does, we model them as distinct types linked by a relationship, in the manner of FRBR's work, expression, manifestation and item (WEMI), rather than as one type with both supertypes.

We considered making every instance type its own consistency unit, with no aggregate declarations; refinement would then cross aggregates, which ADR-0002 rejected.

## Consequences

WEMI-style levels are separate instances linked by relationships (a performance realises a work), so by ADR-0005 the links are checked at commit and each level changes on its own.
