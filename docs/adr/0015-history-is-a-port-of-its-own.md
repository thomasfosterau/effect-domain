# History is a port of its own, and every save carries its change

Pulpit is moving onto the kernel, and its content needs what its version chain gives it: a list of versions with who changed what and why, an edit refused because the page moved on, and a past version restored. The kernel had none of it. `Repository` returns only the current state, `save` said nothing about why it was called, and a handler, having no requirements, cannot read a past version.

The kernel describes each change and reads the past through a separate port:

- **`Repository.Save` carries a `History.Change`**: the action, the commit's time and actor, and details (a note, whether it is minor, who proposed it) the caller supplies in scope, as it does the actor.
- **`History` is a second port per aggregate**, `aggregate.History`, with the entries of an instance and one version's state. Only a backend that keeps versions provides it, so asking for history from one that doesn't is a missing requirement at compile time.
- **`Aggregate.revert` reads the past state itself** and gives it to a pure `decide` with the current one. The result is a new version.
- **An expected version is an option of `execute`**, failing `StaleVersion`, which only that form adds to the error channel.

## Considered Options

- **Methods on `Repository`.** Every repository would need them, and one with a row per instance could only fail or answer with an empty history that looks real.
- **A revert command carrying the past state.** Its payload would come from the caller, which could send any state as "version 3", and an outbox or a client replica would carry whole snapshots.
- **Requirements on handlers.** `decide` runs offline against a replica; a handler that reads a port could not.
- **Reusing `VersionConflict` for a stale edit.** Callers retry a conflict, and retrying a stale edit overwrites the newer version it was meant to protect.
- **Rebuilding history from the outbox.** Its events explain changes to consumers and are drained; they don't hold the state.

## Consequences

- `change` is required on `Save`, so a backend sees it in the types. Only code that calls `save` itself, such as an adapter's own tests, has to supply one.
- Archiving stays the only deletion (`ARCHIVE-001`). A backend whose versions have a tombstone writes one for `archive` and an ordinary version for `restore`. Erasing an instance, for privacy say, stays outside the kernel.
- An archived instance is restored before it is reverted, in one transaction where the caller wants one step. That is two versions.
- An instance refined since the past version keeps its type; `History.reapply` fails `InvalidRefinement` when a past value is no longer allowed.
- A feed of changes across instances is a backend's own query, not part of the port.
