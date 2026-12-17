---
"@thomasfosterau/effect-domain": patch
---

`SqlRepository`'s `load` selects only the id and version columns and the state's own: `state` by default, or the keys of the `columns` codec's encoded side when it is a struct (every column otherwise, as before). Other columns on the application's table, such as a search vector or a read model, are no longer transferred on every command.
