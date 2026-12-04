/**
 * The kernel's `Transaction` over Effect's own `SqlClient` (`effect/sql`):
 * each `atomically` is a `withTransaction`, so a nested one is a SAVEPOINT,
 * and the ports run on the transaction's connection. Any Effect SQL driver
 * provides the client.
 *
 * @since 0.1.0
 */
import { TransientFailure } from "@thomasfosterau/effect-domain/Errors";
import { InTransaction, Transaction } from "@thomasfosterau/effect-domain/Transaction";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";

/**
 * The `InTransaction` backend name this package's transactions carry.
 *
 * @category constants
 * @since 0.1.0
 */
export const backend = "sql";

/**
 * A port of this package was used where no `SqlClient` transaction is open:
 * `InTransaction` came from another backend. A defect, never a typed failure
 * (`TX-002`).
 *
 * @category errors
 * @since 0.1.0
 */
export class NoOpenTransaction extends Schema.TaggedError<
  NoOpenTransaction,
  { readonly brand: unique symbol }
>()("NoOpenTransaction", { port: Schema.String }) {}

/**
 * Maps a driver failure: `TransientFailure` when the driver marks it
 * retryable (a lost connection, a deadlock, a serialization failure, a
 * timeout), a defect otherwise.
 *
 * @example
 * ```ts
 * import * as Effect from "effect/Effect";
 * import { SqlError, DeadlockError } from "effect/sql/SqlError";
 * import { Transaction } from "@thomasfosterau/effect-domain-sql";
 *
 * const failure = Transaction.fromSqlError(
 *   new SqlError({ reason: new DeadlockError({ cause: "deadlock detected" }) }),
 * );
 * Effect.runSync(Effect.flip(failure)); // TransientFailure
 * ```
 *
 * @category errors
 * @since 0.1.0
 */
export const fromSqlError = (error: SqlError): Effect.Effect<never, TransientFailure> =>
  error.isRetryable
    ? Effect.fail(new TransientFailure({ message: error.message, cause: error }))
    : Effect.die(error);

/**
 * The `SqlClient` a port writes through, checked to have a transaction open:
 * without one it dies with {@link NoOpenTransaction} (`TX-002`).
 *
 * @category constructors
 * @since 0.1.0
 */
export const openClient = (
  sql: SqlClient.SqlClient,
  port: string,
): Effect.Effect<SqlClient.SqlClient, never, InTransaction> =>
  Effect.andThen(
    InTransaction,
    Effect.flatMap(Effect.serviceOption(sql.transactionService), (open) =>
      Option.isSome(open) ? Effect.succeed(sql) : Effect.die(new NoOpenTransaction({ port })),
    ),
  );

/**
 * `Transaction` over the `SqlClient` in context. Every `atomically` is a
 * `withTransaction`: the outermost one a transaction, a nested one a
 * SAVEPOINT that its own failure rolls back (`TX-001`). A driver failure,
 * including a failed `COMMIT`, goes through {@link fromSqlError}.
 *
 * To set an isolation level, provide `SqlClient.BeginTransaction` around the
 * outermost `atomically`.
 *
 * @example
 * ```ts
 * import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
 * import { Transaction as Domain } from "@thomasfosterau/effect-domain";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import { Transaction } from "@thomasfosterau/effect-domain-sql";
 *
 * const program = Domain.atomically(Effect.succeed("committed"));
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(
 *       Transaction.layer.pipe(Layer.provide(SqliteClient.layer({ filename: ":memory:" }))),
 *     ),
 *   ),
 * );
 * ```
 *
 * @category layers
 * @since 0.1.0
 */
export const layer: Layer.Layer<Transaction, never, SqlClient.SqlClient> = Layer.effect(
  Transaction,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return Transaction.of({
      atomically: (work) =>
        sql
          .withTransaction(Effect.provideService(work, InTransaction, { backend }))
          .pipe(Effect.catchIf(isSqlError, fromSqlError)),
    });
  }),
);
