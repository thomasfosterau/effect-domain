---
"@thomasfosterau/effect-domain": minor
---

Declare tenancy, audit stamps and archiving as stamped fields. `Tenancy.fields`, `Audit.fields` and `Archive.fields` are kernel-managed fields a type spreads into its own, and `Aggregate.execute` fills them on a rooted aggregate at commit from the clock, `Audit.CurrentActor` and `Tenancy.CurrentTenant`. A command on another tenant's instance fails the new `CrossTenantAccess`; `Archive.Archive` and `Archive.Restore` (with `Archive.archive` / `Archive.restore` and the `Archived` / `Restored` events) replace hard deletes, and any other command on an archived instance fails the new `InstanceArchived`. `Archive.isActive` is the default read filter. `execute`'s error channel gains both errors, and `FieldRole.ManagedValues` no longer asks for stamped fields.
