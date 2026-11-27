---
"@thomasfosterau/effect-domain": minor
---

Declare aggregates on a root type. `Aggregate.partition(ontology, { roots, assign })` divides an ontology into aggregates, placing a type that reaches two roots by its assignment and throwing `DeclarationError` when one is unassigned. `Aggregate.forRoot(root, { partition, id, events })` declares the aggregate over that root's extent, with one repository keyed by the root: `.handles` declares a command on the root and `.on(type).handles` one on a type below it, inherited down its extent, and `execute` runs the handler declared nearest the instance type. A command reaching an instance outside every declaring type fails the new `CommandNotApplicable`. `Type.patch` replaces declared fields while keeping an instance's type.
