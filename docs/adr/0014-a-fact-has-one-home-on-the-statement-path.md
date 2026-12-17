# A fact about an instance has one home, on a path from open to typed

The website and PreferenceFlow both plan Wikidata-style statements: some properties with a shape of their own, a generic statement for the rest, ranks, and one best value projected onto each entity. The kernel already had two of the representations involved, reified relationships (ADR-0005) and open statements (ADR-0003), but nothing related them, so the same fact could have been modelled three ways at once.

A fact about an instance is held in exactly one of three places, in order of preference:

1. **A declared field, or a typed relator type**: a reified relationship (ADR-0005) whose instances are statements of one property, with fields and constraints of their own (a membership's role and dates, a citation's locator).
2. **A property statement**: an instance of a generic statement type, whose property is a governed declaration with a datatype, a domain and a range, so its value is checked but needs no type of its own.
3. **An open statement** (ADR-0003): opaque and uninterpreted, for a property no declaration governs yet.

A property moves up this path by **promotion**, as it earns a declaration and then a shape: its statements keep their identities and histories, and once promoted the property is never held in two places at once. Typed relator types and property statements share one **statement** shape, so readers need not care where a fact lives: a subject, a property, a value, a **rank** (`preferred`, `normal` or `deprecated`) and an optional time. A reader that wants one value per property takes the best-ranked statements, ignoring deprecated ones (Wikidata's truthy rule). Time values in statements are EDTF (effect-ext's `Edtf`), so an uncertain, approximate or partly unspecified date is a value rather than a free-text note, and sorts by its day bounds.

## Considered Options

- **Open statements only, interpreted on read.** Keeps the kernel small, but every reader re-parses untyped values, and a property with a real shape (a role, a date range) never gets one.
- **Typed relator types only.** Every new property would need a type, a migration and a release before a single value could be checked; imports would fall back to open statements for everything else, and nothing would connect the two.
- **Ranks as a review state.** Wikidata's ranks say which value is current or true; whether anyone has reviewed a statement is a separate question, and folding the two makes an unreviewed preferred value impossible to express.

## Consequences

- Typed relator types and property statements are ordinary instances, with their own ids, versions and outbox entries; open statements stay part of their subject's state, as ADR-0003 says. Promoting a property is a command per statement (or one atomic batch) that keeps each statement's id.
- Review state is not a rank: an unreviewed statement is a moderation state, which Pulpit's traits own.
- **Certainty** (an editorial judgement about the fact) is distinct from **extraction confidence** (a model's score that gates whether an extracted statement is published); a statement may record both, and neither is its rank.
- Provenance and references stay in each application until both have built theirs; the kernel adds a shared shape only once the two agree.
- The kernel's `Statement` trait, property statements and identifiers follow from this record; the EDTF dependency comes through effect-ext, which the kernel already imports.
