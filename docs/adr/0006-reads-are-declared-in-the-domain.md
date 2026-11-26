# Reads are declared in the domain and implemented per backend

A read is declared once in the domain, persistence-neutral, and implemented separately, as `HttpApi` separates an endpoint's declaration from its handler. The declaration names the type it reads (ranging over its extent), its parameters, its result schema and any computed fields; the filter, sort and window it accepts are effect-ext's `Query` (an `Expr` tree checked against the result's fields), so a read is data a backend compiles rather than a closure it calls. Every read has an in-memory implementation derived from the declaration (`Query.run` over loaded instances, computed fields evaluated by their domain function), which tests, the offline client and a first prototype use; a backend supplies a faster implementation (SQL over the table encoding, a legation replica) that must agree with it. A subtype's read is the composition of its supertypes' reads with its own declared fields, keyed by id, so a backend implements each type's own part once and the composition follows the ontology's DAG.

We considered reads that bypass the domain and query the tables directly: simpler at first, but it puts read logic in each backend and leaves the offline client and tests without it.

## Consequences

A computed field is declared with a pure function of the instance's state; filtering or sorting on one works in memory at once and in SQL only once the backend implements it, and the read declaration says which. The JSON:API filter parameters parse into `Query` through `QueryParams` (the brackets dialect), so a resource encoding's filters are the read's. Whether legation's `Predicate` and effect-jsonapi's own filter grammar become translations of `Expr` is still open.
