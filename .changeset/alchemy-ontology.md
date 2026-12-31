---
"@thomasfosterau/effect-domain": minor
---

Declare an ontology as an Alchemy Domain aggregate (experimental). `DomainOntology.on` makes a root type's extent the state of a `Domain.Aggregate`, with handlers that name the types they accept, and `DomainOntology.aggregate` checks them when the module loads and makes the kernel's side for a repository, the platform and the adapters. `DomainTrait.make` declares a trait with Alchemy commands and events, and `DomainErrors` has the kernel's failures as `Domain.Rejection`s.

`DomainPlatform` fills the tenant, audit and archive stamps of such an aggregate, keeps an instance to its tenant and refuses changes to an archived one. `DomainPlatform.expecting` sends a command only at the version the caller saw, and `DomainPlatform.revert` takes an instance back to a past version from its history. A command id is now kept apart for each tenant and actor. Nothing outside the experimental modules changes.
