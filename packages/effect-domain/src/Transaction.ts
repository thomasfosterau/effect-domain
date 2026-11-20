/**
 * The consistency boundary: an all-or-nothing transaction on whatever backend
 * the application provides. There is no unit of work and no change tracking;
 * every write goes to the backend inside the open transaction.
 *
 * @since 0.1.0
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { TransientFailure } from "./Errors.ts";

/**
 * Present in the context only inside {@link atomically}. Every repository and
 * outbox operation requires it, so a write outside a transaction fails to
 * type-check (`TX-002`).
 *
 * @effect-leakable-service
 * @category services
 * @since 0.1.0
 */
export class InTransaction extends Context.Service<
  InTransaction,
  {
    /** The adapter that opened the transaction, for diagnostics (`"memory"`, `"postgres"`, …). */
    readonly backend: string;
  }
>()("effect-domain/InTransaction") {}

/**
 * The port an adapter fills. A backend qualifies only if it can honour the
 * contract (`TX-001`):
 *
 * - **All or nothing.** If `work` succeeds every write in it commits; if it
 *   fails, dies or is interrupted, none does.
 * - **Nesting is a savepoint.** `atomically` inside an open transaction rolls
 *   back only its own writes on failure, so the outer work may recover.
 * - **Conflicts are detected.** Two transactions saving the same instance at
 *   the same expected version cannot both commit; the loser's repository
 *   fails `VersionConflict`.
 *
 * A failure of the backend itself (a dropped connection, a serialization
 * failure) is `TransientFailure`.
 *
 * @category services
 * @since 0.1.0
 */
export class Transaction extends Context.Service<
  Transaction,
  {
    readonly atomically: <A, E, R>(
      work: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | TransientFailure, Exclude<R, InTransaction>>;
  }
>()("effect-domain/Transaction") {}

/**
 * Run `work` in one transaction of the provided backend. One command per
 * transaction is the default; a JSON:API atomic request or a sync push runs
 * every command in one.
 *
 * @example
 * ```ts
 * import { Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import { strictEqual } from "node:assert"
 *
 * const program = Transaction.atomically(
 *   Effect.gen(function* () {
 *     const tx = yield* Transaction.InTransaction
 *     return tx.backend
 *   }),
 * )
 *
 * strictEqual(Effect.runSync(program.pipe(Effect.provide(Testing.layer))), "memory")
 * ```
 *
 * @category combinators
 * @since 0.1.0
 */
export const atomically = <A, E, R>(
  work: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | TransientFailure, Exclude<R, InTransaction> | Transaction> =>
  Transaction.use((transaction) => transaction.atomically(work));
