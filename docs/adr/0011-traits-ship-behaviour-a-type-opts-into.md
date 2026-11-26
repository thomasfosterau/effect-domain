# Traits ship behaviour a type opts into

A trait is a declaration of fields, relationships, commands and reads that a type includes, so that a library can ship behaviour an application's own types opt into: Pulpit's publication, review, moderation and translation, effect-auth's owned access. A type that includes a trait gains its fields, relationships and reads, and its commands join the aggregate the type already belongs to, so a trait never forms an aggregate of its own and never crosses an aggregate boundary. A trait is not a type: it has no instances, no extent, no URL and no RDF class, so ADR-0002's rule that every type is instantiable stands, and ADR-0008's rule that a supertype outside the aggregate contributes no commands stands too. Subtypes inherit the traits their supertypes include; a command a type declares itself overrides one a trait gives it, by the same nearest-handler rule.

We considered letting a library ship supertypes with commands, crossing aggregate roots; it would have made a library's supertype a second aggregate root for every type that used it.

## Consequences

A trait may declare correspondences (ADR-0009) for the fields it adds, and each encoding treats its fields as the including type's own. Two traits that declare the same field name on one type are a declaration error.
