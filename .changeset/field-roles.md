---
"@thomasfosterau/effect-domain": minor
---

Add field roles. The new `FieldRole` module marks a declared field `managed` (set by the kernel, never from a payload), `sensitive` (never leaves the server) or `writeOnce` (set on create only), derives the create and update payload schemas and the exposed fields from them, and gives handlers `create`, `update` and `checkTransition`, which fail the new `FieldRoleViolated`. `Type.make` now throws `DeclarationError` when a subtype redeclares a field without a role it inherits.
