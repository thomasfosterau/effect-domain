/**
 * Exactly-once commands for retried requests: a command's result is stored
 * under the request's idempotency key, through `Persistence`
 * (`effect/persistence`), in the command's own transaction, and a retry with
 * the same key replays it instead of deciding again.
 *
 * @since 0.1.0
 */
import { TransientFailure } from "@thomasfosterau/effect-domain/Errors";
import type { InTransaction } from "@thomasfosterau/effect-domain/Transaction";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Persistable from "effect/persistence/Persistable";
import { Persistence } from "effect/persistence/Persistence";
import * as PrimaryKey from "effect/PrimaryKey";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { openClient } from "./Transaction.ts";

/**
 * A store of command results by idempotency key.
 *
 * @category models
 * @since 0.1.0
 */
export interface Idempotency<A> {
  /**
   * Runs `work` once per `key`. With a result stored under `key`, it returns
   * that result and runs nothing; otherwise it runs `work` and, when it
   * succeeds, stores the result in the open transaction. A failure stores
   * nothing, so a retry decides again.
   */
  readonly once: <E, R>(
    key: string,
    work: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | TransientFailure, R | InTransaction>;
}

/**
 * What {@link make} stores.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<A, I> {
  /** The store's name: one per kind of request. */
  readonly storeId: string;
  /** The result's schema, for storing and replaying it. */
  readonly success: Schema.Codec<A, I>;
  /** How long a result stays replayable. Default: forever. */
  readonly timeToLive?: Duration.Input;
}

/** A persistence failure is a backend failure, retryable like the transaction it was in. */
const fromPersistenceError = (error: { readonly message: string }): TransientFailure =>
  new TransientFailure({ message: error.message, cause: error });

/**
 * A store of command results on the `Persistence` in context. With
 * `Persistence.layerSql` on the transaction's `SqlClient`, a result is a row
 * the command's transaction writes: it is stored only if the command commits,
 * and a rolled-back attempt leaves the key free (`TX-001`). `once` requires
 * `InTransaction` and dies outside a `SqlClient` transaction (`TX-002`).
 *
 * Two attempts with one key that run at the same time both miss; the
 * version guard on what they write lets only one commit (`AGG-001`), and the
 * other fails `VersionConflict`, which a retry then replays.
 *
 * @example
 * ```ts
 * import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
 * import { Transaction as Domain } from "@thomasfosterau/effect-domain";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as Persistence from "effect/persistence/Persistence";
 * import * as Schema from "effect/Schema";
 * import { Idempotency, Transaction } from "@thomasfosterau/effect-domain-sql";
 *
 * const program = Effect.gen(function* () {
 *   const results = yield* Idempotency.make({ storeId: "pushes", success: Schema.Number });
 *   let runs = 0;
 *   const push = Domain.atomically(results.once("request-1", Effect.sync(() => ++runs)));
 *   yield* push;
 *   yield* push; // replayed: `runs` is still 1
 *   return runs;
 * }).pipe(Effect.scoped);
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(
 *       Layer.merge(Transaction.layer, Persistence.layerSql).pipe(
 *         Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
 *       ),
 *     ),
 *   ),
 * );
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <A, I>(
  options: Options<A, I>,
): Effect.Effect<Idempotency<A>, never, Persistence | SqlClient.SqlClient | Scope.Scope> =>
  Effect.gen(function* () {
    const client = yield* SqlClient.SqlClient;
    const { timeToLive } = options;
    const { storeId } = options;
    const store = yield* Persistence.use((persistence) =>
      timeToLive === undefined
        ? persistence.make({ storeId })
        : persistence.make({ storeId, timeToLive: () => timeToLive }),
    );
    const keyOf = (key: string): Persistable.Persistable<Schema.Codec<A, I>, Schema.Never> => ({
      [PrimaryKey.symbol]: () => key,
      [Persistable.symbol]: { success: options.success, error: Schema.Never },
    });
    return {
      once: <E, R>(key: string, work: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          yield* openClient(client, "Idempotency");
          const persistable = keyOf(key);
          const stored = yield* store
            .get(persistable)
            .pipe(
              Effect.catchTag("SchemaError", Effect.die),
              Effect.mapError(fromPersistenceError),
            );
          if (stored !== undefined && Exit.isSuccess(stored)) {
            return stored.value;
          }
          const result = yield* work;
          yield* store
            .set(persistable, Exit.succeed(result))
            .pipe(
              Effect.catchTag("SchemaError", Effect.die),
              Effect.mapError(fromPersistenceError),
            );
          return result;
        }),
    };
  });
