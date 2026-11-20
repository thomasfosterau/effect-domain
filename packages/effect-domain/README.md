# @thomasfosterau/effect-domain

The domain-driven design kernel: aggregates, commands decided by pure Effects, and the `Transaction`, `Repository` and `Outbox` ports an adapter fills. It imports only `effect`, so it runs in the browser as well as on the server.

> [!CAUTION]
> Experimental and pre-1.0. The API may change in any release.

## Modules

| Import | What it is |
| --- | --- |
| `@thomasfosterau/effect-domain` | Every module below except `Testing`, as a namespace. |
| `./Aggregate` | `make`, `.creates`, `.handles`, `execute`. |
| `./Decision` | `accept`, `unchanged`: what a handler returns. |
| `./Transaction` | The `Transaction` port, `atomically` and the `InTransaction` marker. |
| `./Repository` | The repository port and `Version`. |
| `./Outbox` | The outbox port and its `Entry`. |
| `./Errors` | `AggregateNotFound`, `AggregateAlreadyExists`, `VersionConflict`, `TransientFailure`. |
| `./Testing` | An in-memory backend for every port. |

The [guide](../../docs/README.md) explains the model and each port's contract.

## License

[MIT](LICENSE.md)
