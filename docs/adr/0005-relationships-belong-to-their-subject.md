# Relationships are declared in the ontology and belong to their subject

A relationship is declared once in the ontology, with a domain type, a range type (ranging over its extent), a cardinality and an optional named inverse, and is inherited like a declared field. It is stored on its subject as a declared field holding target ids, so the subject's commands change it and it is versioned with the subject; the inverse is never stored but derived by each encoding (a JSON:API related endpoint, an RDF inverse property, a reverse legation edge). Each encoding serialises the other end as an identifier by default. `decide` cannot load a target, so a target's existence and membership of the range are checked at commit by the database and come back as typed rejections through the constraint mapping. A relationship with facts of its own is reified as an instance of its own type: we prefer this, for ontological and normalisation reasons, rather than attributes on a link.

## Consequences

To-many relationships too large to hold on the subject (a collection of thousands of works), and relationships versioned independently of their subject, are deferred until an app needs them; the likely answer is to flip ownership so each member holds a to-one relationship.
