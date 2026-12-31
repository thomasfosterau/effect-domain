/**
 * The consistency boundary: an all-or-nothing transaction on whatever backend
 * the application provides. On a backend with interactive transactions every
 * write goes to it inside the open transaction; on one without ({@link staged},
 * for Cloudflare D1) writes are staged and committed as one guarded batch.
 *
 * @since 0.1.0
 */
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { ConstraintViolated, TransientFailure, VersionConflict } from "./Errors.ts";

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
    /**
     * Set on a {@link staged} transaction: a read inside it sees committed
     * state, never the transaction's own writes.
     *
     * @since 0.3.0
     */
    readonly staged?: true;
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

/**
 * Where a {@link staged} transaction collects its writes of type `W`: the open
 * transaction's buffer, empty outside one. An adapter declares one, once, at
 * module level, with {@link makeJournal}, and its repositories and outbox
 * {@link stage} their writes into it.
 *
 * @category staging
 * @since 0.1.0
 */
export interface Journal<W> {
  readonly current: Context.Reference<Option.Option<Ref.Ref<ReadonlyArray<W>>>>;
}

/**
 * A journal of writes `W`, under a key unique to the adapter that declares it.
 *
 * @category staging
 * @since 0.1.0
 */
export const makeJournal = <W>(key: string): Journal<W> => ({
  current: Context.Reference<Option.Option<Ref.Ref<ReadonlyArray<W>>>>(key, {
    defaultValue: Option.none,
  }),
});

/**
 * Stage `write` in the open {@link staged} transaction, to be committed with
 * the rest of its batch. Staging inside a transaction of another mode is a
 * defect: the repository and the `Transaction` came from different backends.
 *
 * @category staging
 * @since 0.1.0
 */
export const stage = <W>(
  journal: Journal<W>,
  write: W,
): Effect.Effect<void, never, InTransaction> =>
  Effect.flatMap(
    Effect.service(journal.current),
    Option.match({
      onNone: () => Effect.die("a staged write needs a staged transaction of the same backend"),
      onSome: (buffer) => Ref.update(buffer, Array.append(write)),
    }),
  );

/** A failure of the commit itself, kept apart from the failures of the work. */
class CommitFailed extends Schema.TaggedError<CommitFailed, { readonly brand: unique symbol }>()(
  "effect-domain/Transaction/CommitFailed",
  { failure: Schema.Union([VersionConflict, ConstraintViolated, TransientFailure]) },
) {}

/** What a commit's failure on the last attempt becomes (see {@link staged}). */
const commitFailure = (
  failure: VersionConflict | ConstraintViolated | TransientFailure,
): Effect.Effect<never, TransientFailure> =>
  Schema.is(TransientFailure)(failure)
    ? Effect.fail(failure)
    : Schema.is(VersionConflict)(failure)
      ? Effect.fail(
          new TransientFailure({
            message: `${failure.aggregate} ${failure.id} kept changing while this transaction committed`,
            cause: failure,
          }),
        )
      : Effect.die(failure);

/**
 * How a {@link staged} transaction commits its batch, and how often it runs
 * its work.
 *
 * @category staging
 * @since 0.1.0
 */
export interface StagedOptions<W> {
  /** The adapter's name, which `InTransaction` reports. */
  readonly backend: string;
  readonly journal: Journal<W>;
  /**
   * Apply every write, in order, as one atomic batch, or none of them. A
   * write whose version guard does not hold fails `VersionConflict`, and one
   * that breaks a constraint `ConstraintViolated`.
   */
  readonly commit: (
    writes: ReadonlyArray<W>,
  ) => Effect.Effect<void, VersionConflict | ConstraintViolated | TransientFailure>;
  /** How many times the work runs at most, the first included. Default 3. */
  readonly attempts?: number;
}

/**
 * A `Transaction` for a backend without interactive transactions, such as
 * Cloudflare D1. `atomically(work)` runs `work` with a fresh buffer: loads
 * read committed state, and saves and outbox records only {@link stage}
 * version-guarded writes. When `work` succeeds, the batch commits at once,
 * uninterruptibly; if it fails, dies or is interrupted, nothing was written
 * (`TX-001`). A nested `atomically` stages into its own buffer, joined to
 * the outer one only when it succeeds, so it is a savepoint.
 *
 * A commit whose guard fails (another writer committed first) or that breaks
 * a constraint writes nothing, and `work` runs again from its loads, up to
 * `attempts` times in all. A conflict on the last attempt is a
 * `TransientFailure`, and a constraint still broken is a defect, since
 * `send` has already returned: a repository reports the constraints it
 * can check against committed state from `save`, typed (`AGG-003`), and a
 * retry finds a violation a concurrent commit caused that way. There is no
 * read-your-writes: decide from what was loaded, and run commands on one
 * instance in separate transactions. A failure of `work` itself is never
 * retried.
 *
 * @category staging
 * @since 0.1.0
 */
export const staged = <W>(options: StagedOptions<W>): Transaction["Service"] => {
  const { journal, commit } = options;
  const attempts = Math.max(1, options.attempts ?? 3);
  /** Run `work` with a fresh buffer, then hand `finish` what it staged. */
  const buffered = <A, E, R, F>(
    work: Effect.Effect<A, E, R>,
    finish: (writes: ReadonlyArray<W>) => Effect.Effect<void, F>,
  ) =>
    Effect.flatMap(Ref.make<ReadonlyArray<W>>([]), (buffer) =>
      work.pipe(
        Effect.provideService(journal.current, Option.some(buffer)),
        Effect.provideService(InTransaction, { backend: options.backend }),
        Effect.tap(() => Effect.flatMap(Ref.get(buffer), finish)),
      ),
    );
  const nested = <A, E, R>(parent: Ref.Ref<ReadonlyArray<W>>, work: Effect.Effect<A, E, R>) =>
    buffered(work, (writes) => Ref.update(parent, Array.appendAll(writes)));
  const attempt = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    buffered(work, (writes) =>
      Effect.uninterruptible(
        Effect.mapError(commit(writes), (failure) => new CommitFailed({ failure })),
      ),
    );
  return Transaction.of({
    staged: true,
    atomically: <A, E, R>(
      work: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E | TransientFailure, Exclude<R, InTransaction>> =>
      Effect.flatMap(Effect.service(journal.current), (open) =>
        Option.isSome(open)
          ? nested(open.value, work)
          : attempt(work).pipe(
              Effect.retry({
                times: attempts - 1,
                while: (error) =>
                  Schema.is(CommitFailed)(error) && !Schema.is(TransientFailure)(error.failure),
              }),
              Effect.catchIf(Schema.is(CommitFailed), ({ failure }) => commitFailure(failure)),
            ),
      ),
  });
};
