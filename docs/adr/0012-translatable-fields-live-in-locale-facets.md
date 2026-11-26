# Translatable fields live in locale facets of one version

A type marks some declared fields translatable (plain text or a rich-text document); the rest are shared. An instance holds its shared fields once and one locale facet per BCP 47 tag (effect-ext `Langtag`) holding the translatable fields, and every locale shares the instance's id, history and version: a write that touches any locale appends one version of the whole instance, and a command takes a locale patch beside its shared patch with `decide` seeing every locale. Each facet records its lineage: the source locale and source version it translates and its method, human or machine; a facet is stale when its source has moved on, staleness is a kernel read, and machine translation is a seam that lands through a command, directly or as a proposal. A read takes a locale preference list and resolves each instance to the first locale it carries (exact tag, then its prefixes, then the default), reporting the locale it served; a `Query` on a translatable field is evaluated in that locale. This lifts Pulpit's localisation model into the kernel.

We considered a per-field map of language to value, in the manner of `rdf:langString`; it loses the per-locale lineage and the per-locale patch that translation workflows need.

## Consequences

The table encoding is a keyed locale level, one row per instance, locale and version; JSON:API serves one locale per document, negotiated by `Accept-Language` and `Content-Language` with `Vary`; legation's replica holds every locale and resolves on the client; RDF emits language-tagged literals. User-interface strings are effect-l10n's, not domain state.
