# @thomasfosterau/effect-domain

The domain-driven design kernel: aggregates, commands decided by pure Effects, and the `Transaction`, `Repository` and `Outbox` ports an adapter fills. It imports only `effect`, so it runs in the browser as well as on the server.

> [!CAUTION]
> Experimental and pre-1.0. The API may change in any release.

Its model of commands, events, rejections and pure `decide` functions follows [Alchemy](https://alchemy.run/)'s Domain library; the [workspace README](../../README.md#inspiration) says where it departs.

## Modules

| Import | What it is |
| --- | --- |
| `@thomasfosterau/effect-domain` | Every module below except `Testing`, as a namespace. |
| `./Aggregate` | `make`, `.creates`, `.handles`, `.onConstraint`, `execute`. |
| `./Type` | `make`, `of`, `refine`, `isSubtypeOf`: the types of an ontology and their instances. |
| `./Ontology` | `make`: a closed set of types, with each type's extent, its instance schema, and its relationships and inverses. |
| `./Trait` | `make`, `.handles`: fields and commands a library ships for types to include. |
| `./Correspondence` | `equivalent`, `narrower`, `close`, `annotate`: correspondences from types and fields to published ontologies, and `classesOf` and `fields` for encodings. |
| `./FieldRole` | `managed`, `sensitive`, `writeOnce`: field roles every encoding honours, the create and update payloads derived from them, and `create` / `update` / `checkTransition` for handlers. |
| `./Relationship` | `one`, `many`: relationship fields holding target ids; `declarationOf`; `rejectOutOfRange`. |
| `./Tenancy` | `fields`, `CurrentTenant`, `withTenant`: the tenant scope `execute` enforces. |
| `./Audit` | `fields`, `CurrentActor`, `withActor`: created and updated stamps, set at commit. |
| `./Archive` | `fields`, the `Archive` and `Restore` commands and their handlers and events, and `isActive`, the default read filter. |
| `./Stamp` | `stamped`, `apply`: the stamped fields `execute` fills at commit. |
| `./OpenStatement` | The open statements an instance carries beside its declared fields, `merge` and `assertedClasses`. |
| `./Decision` | `accept`, `unchanged`: what a handler returns. |
| `./Transaction` | The `Transaction` port, `atomically` and the `InTransaction` marker; `staged`, `makeJournal` and `stage` for backends without interactive transactions. |
| `./Repository` | The repository port and `Version`. |
| `./Outbox` | The outbox port and its `Entry`. |
| `./Errors` | `AggregateNotFound`, `AggregateAlreadyExists`, `VersionConflict`, `ConstraintViolated`, `TransientFailure`, `DeclarationError`, `InvalidRefinement`, `RelationshipOutOfRange`. |
| `./Testing` | An in-memory backend for every port, in either transaction mode (`layer`, `layerStaged`). |
| `./Errors` | `AggregateNotFound`, `AggregateAlreadyExists`, `VersionConflict`, `ConstraintViolated`, `TransientFailure`, `DeclarationError`, `InvalidRefinement`, `RelationshipOutOfRange`, `CrossTenantAccess`, `InstanceArchived`. |
| `./Testing` | An in-memory backend for every port. |

The [guide](../../docs/README.md) explains the model and each port's contract.

## License

[MIT](LICENSE.md)
