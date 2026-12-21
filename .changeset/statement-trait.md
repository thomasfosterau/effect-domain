---
"@thomasfosterau/effect-domain": minor
---

Add `Statement`: a trait giving a type a rank (preferred, normal or deprecated; normal when left out), an optional certainty and an optional EDTF valid period, with `SetRank` and `RankChanged`, and `Statement.best`, Wikidata's truthy rule. The kernel now depends on `@thomasfosterau/effect-ext` ^0.13.0 for `Edtf`.
