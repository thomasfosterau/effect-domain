---
"@thomasfosterau/effect-domain": patch
---

`VersionTree.define` accepts a keyed level of the same name on a leaf and on a leaf below it. A leaf reads only its own keyed level, so the two never meet.
