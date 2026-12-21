---
"@thomasfosterau/effect-domain": minor
---

Add `Identifiers` and `Matches` traits. `Identifiers.trait` keeps an instance's external identifiers (scheme, value and an optional EDTF valid period) as a versioned field, `Identifiers.rejectTaken` maps a backend's scheme-and-value unique constraint to `IdentifierTaken`, and `Identifiers.iri` formats one through a scheme's formatter URL. `Matches.trait` records SKOS-style matches to external IRIs with a strength and optional certainty, and `Matches.exact` lists the exact ones.
