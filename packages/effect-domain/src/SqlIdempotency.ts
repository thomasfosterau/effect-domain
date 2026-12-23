/**
 * Exactly-once commands for retried requests: a command's result is stored
 * under the request's idempotency key, scoped to the tenant and actor who
 * sent it, through `Persistence` (`effect/persistence`), in the command's
 * own transaction, and a retry of the same request replays it instead of
 * deciding again (`IDEM-001`).
 *
 * @since 0.1.0
 */
import { CrossTenantAccess, IdempotencyConflict, TransientFailure } from "./Errors.ts";
import { CurrentActor } from "./Audit.ts";
import { CurrentTenant } from "./Tenancy.ts";
import type { InTransaction } from "./Transaction.ts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Persistable from "effect/persistence/Persistable";
import { Persistence } from "effect/persistence/Persistence";
import * as PrimaryKey from "effect/PrimaryKey";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { openClient } from "./SqlTransaction.ts";

/**
 * A store of command results by idempotency key.
 *
 * @category models
 * @since 0.1.0
 */
export interface Idempotency<A, Request> {
  /**
   * Runs `work` once per `key` and `request`. The key is scoped to the
   * current `Tenancy.CurrentTenant` and `Audit.CurrentActor`, so another
   * tenant or actor sending the same key never shares its result. With a
   * result stored under it for the same `request`, `once` returns that
   * result and runs nothing; stored for a different one, it fails
   * `IdempotencyConflict`; otherwise it runs `work` and, when it succeeds,
   * stores the result with the request's fingerprint in the open
   * transaction. A failure stores nothing, so a retry decides again.
   */
  readonly once: <E, R>(
    key: string,
    request: Request,
    work: Effect.Effect<A, E, R>,
  ) => Effect.Effect<
    A,
    E | TransientFailure | IdempotencyConflict | CrossTenantAccess,
    R | InTransaction
  >;
}

/**
 * What {@link make} stores.
 *
 * @category models
 * @since 0.1.0
 */
export interface Options<A, I, Request, RequestEncoded> {
  /** The store's name: one per kind of request. */
  readonly storeId: string;
  /** The result's schema, for storing and replaying it. */
  readonly success: Schema.Codec<A, I>;
  /**
   * The request's schema: a SHA-256 digest of its JSON encoding is stored
   * with the result, and a replay must carry the same.
   *
   * @since 0.1.0
   */
  readonly request: Schema.Codec<Request, RequestEncoded>;
  /** How long a result stays replayable. Default: forever. */
  readonly timeToLive?: Duration.Input;
  /**
   * Whether every request runs in a tenant: `once` fails `CrossTenantAccess`
   * with no `Tenancy.CurrentTenant` in scope, and runs nothing. Set it in an
   * application with tenant-scoped types. Default `false`.
   *
   * @since 0.1.0
   */
  readonly requireTenant?: boolean;
}

/** A persistence failure is a backend failure, retryable like the transaction it was in. */
const fromPersistenceError = (error: { readonly message: string }): TransientFailure =>
  new TransientFailure({ message: error.message, cause: error });

/** The stored key: the tenant, the actor and the client's key, unambiguously joined. */
const scopedKey = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.toCodecJson(
      Schema.Tuple([Schema.Option(Schema.String), Schema.Option(Schema.String), Schema.String]),
    ),
  ),
);

/**
 * A store of command results on the `Persistence` in context. With
 * `Persistence.layerSql` on the transaction's `SqlClient`, a result is a row
 * the command's transaction writes: it is stored only if the command commits,
 * and a rolled-back attempt leaves the key free (`TX-001`). `once` requires
 * `InTransaction` and dies outside a `SqlClient` transaction (`TX-002`).
 *
 * A key is stored under the current tenant and actor (`IDEM-001`), so a
 * client's `Idempotency-Key` header can be passed to `once` as it is: it
 * never reaches another tenant's or actor's result. Never derive a store's
 * key some other way that drops them, or one caller can replay another's
 * result. A replay must also carry the request the result answered, by the
 * digest of its encoding, or it fails `IdempotencyConflict`.
 *
 * Two attempts with one key that run at the same time both miss; the
 * version guard on what they write lets only one commit (`AGG-001`), and the
 * other fails `VersionConflict`, which a retry then replays. A command that
 * creates an instance under a fresh id has no such guard: give it an id
 * derived from the key, or a unique constraint, so the race still has one
 * winner.
 *
 * @example
 * ```ts
 * import * as SqliteClient from "@effect/sql-sqlite-node/SqliteClient";
 * import * as Effect from "effect/Effect";
 * import * as Layer from "effect/Layer";
 * import * as Persistence from "effect/persistence/Persistence";
 * import * as Schema from "effect/Schema";
 * import { SqlIdempotency, SqlTransaction, Tenancy, Transaction } from "@thomasfosterau/effect-domain";
 * import { strictEqual } from "node:assert";
 *
 * const program = Effect.gen(function* () {
 *   const results = yield* SqlIdempotency.make({
 *     storeId: "pushes",
 *     success: Schema.Number,
 *     request: Schema.Struct({ amount: Schema.Number }),
 *   });
 *   let runs = 0;
 *   const push = Transaction.atomically(
 *     results.once("request-1", { amount: 5 }, Effect.sync(() => ++runs)),
 *   );
 *   yield* push;
 *   yield* push; // replayed: `runs` is still 1
 *   yield* push.pipe(Tenancy.withTenant("globex")); // another tenant's key: runs again
 *   return runs;
 * }).pipe(Effect.scoped);
 *
 * Effect.runPromise(
 *   program.pipe(
 *     Effect.provide(
 *       Layer.merge(SqlTransaction.layer, Persistence.layerSql).pipe(
 *         Layer.provideMerge(SqliteClient.layer({ filename: ":memory:" })),
 *       ),
 *     ),
 *   ),
 * ).then((runs) => strictEqual(runs, 2));
 * ```
 *
 * @category constructors
 * @since 0.1.0
 */
export const make = <A, I, Request, RequestEncoded>(
  options: Options<A, I, Request, RequestEncoded>,
): Effect.Effect<Idempotency<A, Request>, never, Persistence | SqlClient.SqlClient | Scope.Scope> =>
  Effect.gen(function* () {
    const client = yield* SqlClient.SqlClient;
    const digest = Context.get(yield* Layer.build(Digest.layerWebCrypto), Digest.Digest);
    const { storeId, timeToLive } = options;
    const store = yield* Persistence.use((persistence) =>
      timeToLive === undefined
        ? persistence.make({ storeId })
        : persistence.make({ storeId, timeToLive: () => timeToLive }),
    );

    const Stored = Schema.Struct({ fingerprint: Schema.String, result: options.success });
    const encodeRequest = Schema.encodeEffect(
      Schema.fromJsonString(Schema.toCodecJson(options.request)),
    );
    const persistableOf = (key: string): Persistable.Persistable<typeof Stored, Schema.Never> => ({
      [PrimaryKey.symbol]: () => key,
      [Persistable.symbol]: { success: Stored, error: Schema.Never },
    });
    return {
      once: <E, R>(key: string, request: Request, work: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          yield* openClient(client, "Idempotency");
          const tenant = Option.map(yield* Effect.serviceOption(CurrentTenant), ({ id }) => id);
          if (options.requireTenant === true && Option.isNone(tenant)) {
            return yield* new CrossTenantAccess({ aggregate: storeId, id: "" });
          }
          const actor = Option.map(yield* Effect.serviceOption(CurrentActor), ({ id }) => id);
          const persistable = persistableOf(scopedKey([tenant, actor, key]));
          const encoded = yield* Effect.orDie(encodeRequest(request));
          const fingerprint = yield* digest.digestHex(
            Digest.sha256,
            new TextEncoder().encode(encoded),
          );
          const stored = yield* store
            .get(persistable)
            .pipe(
              Effect.catchTag("SchemaError", Effect.die),
              Effect.mapError(fromPersistenceError),
            );
          if (stored !== undefined && Exit.isSuccess(stored)) {
            if (stored.value.fingerprint !== fingerprint) {
              return yield* new IdempotencyConflict({ storeId, key });
            }
            return stored.value.result;
          }
          const result = yield* work;
          yield* store
            .set(persistable, Exit.succeed({ fingerprint, result }))
            .pipe(
              Effect.catchTag("SchemaError", Effect.die),
              Effect.mapError(fromPersistenceError),
            );

          return result;
        }),
    };
  });
