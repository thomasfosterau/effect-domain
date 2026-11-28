# Encodings read field roles, not a closed variant set

Each encoding needs to know a few facts about a declared field that hold at every boundary: whether the kernel sets it (id, version, audit stamps), so no create or update payload may carry it; whether it is sensitive, so it stays in state and tables but never leaves the server in a resource, a legation replica or RDF; and whether it is write-once, settable on create and never after. These are domain facts, so the kernel declares them once as field roles, inert annotations on declared fields like `dbColumn`, and every encoding honours them when it derives its forms. Everything else an encoding needs (column names, attribute names, predicates) stays in annotations its own library owns.

We considered Effect's `VariantSchema`, which `effect/schema/Model` uses for its `select`, `insert`, `update` and `json` variants, with the kernel defining a base and each library adding its own variants. Its variant set is closed when it is made, so the kernel would have to name every encoding (against ADR-0010); a field that carries variant-specific schemas silently drops out of a variant whose name its config lacks; variants only swap or drop one field's schema, while encodings restructure (relationships, locale levels, predicates); and its classes inherit from one parent, where the ontology is a DAG with traits.

## Consequences

Declared fields stay a plain Schema field map, merged from supertypes and traits. A command's input never contains a kernel-managed field, and the resource encoding derives its create and update payloads from the roles. An adapter may still use `VariantSchema` privately for its own operation shapes.
