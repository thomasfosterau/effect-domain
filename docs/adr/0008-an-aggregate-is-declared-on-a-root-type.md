# An aggregate is declared on a root type

Each aggregate is declared on one root type and covers that type's extent. A type whose supertypes reach two aggregates' roots is allowed, and is placed in exactly one of them by declaration; its other supertypes contribute fields, relationships and reads but not commands. Commands are declared on a type and inherited down its extent; when one arrives, the handler on the type nearest the instance type wins, so a subtype can override what it inherits. Refinement is a command of the aggregate.

A careful ontology makes the cross-root case rare: where one word names both a work and its occurrence, as a seminar does, we model them as distinct types linked by a relationship, in the manner of FRBR's work, expression, manifestation and item (WEMI), rather than as one type with both supertypes.

We considered making every instance type its own consistency unit, with no aggregate declarations; refinement would then cross aggregates, which ADR-0002 rejected.

## Consequences

Each WEMI level, and each occurrent such as a performance, is its own aggregate, linked to the others by relationships (a performance realises a work) that ADR-0005 checks at commit; each changes on its own and conflicts only with edits to itself. A rule spanning instances becomes a relationship constraint, or a command on the instance that owns the limit. We considered one aggregate per work holding its whole tree, for richer invariants, and rejected it: every edit to any item would contend with every other edit to the work.
