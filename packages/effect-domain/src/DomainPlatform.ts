/**
 * Hosts Alchemy Domain models (`@alchemy.run/domain`) on the kernel's ports, so
 * that a command, its views and its policies commit in one transaction, with
 * each aggregate's state in the application's own table. Experimental. It
 * imports Alchemy, an optional peer, so it is a subpath only.
 *
 * @since 0.3.0
 */
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import { type HostedModel, Platform } from "@alchemy.run/domain/Platform";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Aggregate from "./Aggregate.ts";
import { DomainStore } from "./DomainStore.ts";
import { ModelNotHostable, type TransientFailure, type VersionConflict } from "./Errors.ts";
import { framed, repositoryWithCopies, withCopies } from "./internal/platform/frame.ts";
import * as Host from "./internal/platform/host.ts";
import { Outbox } from "./Outbox.ts";
import type * as Repository from "./Repository.ts";
import { Transaction } from "./Transaction.ts";

/**
 * Any aggregate {@link aggregate} makes.
 *
 * @category models
 * @since 0.3.0
 */
export interface AnyAggregate {
  readonly name: string;
  readonly id: Schema.Top;
  readonly state: Schema.Top;
  readonly constraints: Record.ReadonlyRecord<string, unknown>;
}

/**
 * The events of an Alchemy aggregate, as its kernel aggregate types them.
 *
 * @category type-level
 * @since 0.3.0
 */
export type EventOf<A extends AlchemyAggregate.Any> = Extract<
  AlchemyAggregate.EventOf<A>,
  Aggregate.Tagged
>;

/**
 * The kernel's side of an Alchemy aggregate: its name, id, state and events,
 * and no commands, which Alchemy's `decide` handles. Give it to a repository
 * (`SqlRepository.layer`, `Testing.repository`, an adapter's), so the state
 * lives in a table you define, and to {@link layer}. Chain `.onConstraint` to
 * turn a database constraint into one of the command's rejections (`AGG-003`).
 *
 * `stored` decodes an instance stored in an older shape, as in
 * `Aggregate.make`.
 *
 * @category constructors
 * @since 0.3.0
 */
export const aggregate = <A extends AlchemyAggregate.Any>(
  source: A,
  options: {
    readonly stored?: Schema.Codec<AlchemyAggregate.StateOf<A>, unknown>;
  } = {},
): Aggregate.Aggregate<
  A["aggregateName"],
  AlchemyAggregate.IdOf<A>,
  AlchemyAggregate.StateOf<A>,
  EventOf<A>,
  never,
  never
> => {
  const { aggregateName, definition } = source;
  const { id, state, events } = definition;
  // SAFETY: `StateOf`, `IdOf` and `EventOf` are the decoded types of these very
  // schemas, which Alchemy keeps free of services and requires a JSON form of.
  return Aggregate.make(aggregateName, {
    id,
    state,
    ...options,
    events,
  } as unknown as Parameters<typeof Aggregate.make>[1]) as never;
};

/**
 * How {@link layer} runs the models it hosts.
 *
 * @category models
 * @since 0.3.0
 */
export interface Options {
  /**
   * How many times a command runs at most when another writer gets in first,
   * in a transaction the platform opened. Default 3.
   */
  readonly attempts?: number;
  /**
   * How many deliveries in a row, each caused by the one before, a command may
   * lead to. One more is a `ReactionDepthExceeded` defect, which catches a
   * policy that triggers itself. Default 16.
   */
  readonly maxDepth?: number;
  /** How often a watched instance or view is read again. Default one second. */
  readonly pollInterval?: Duration.Input;
}

/**
 * The repositories {@link layer} needs: one for each of its aggregates.
 *
 * @category type-level
 * @since 0.3.0
 */
export type RepositoriesOf<A extends AnyAggregate> = A extends AnyAggregate
  ? Repository.For<A["name"]>
  : never;

/** Who holds a name on the platform: the model, by the identity Alchemy gives it. */
interface Claim {
  readonly owner: HostedModel["id"];
  readonly model: string;
  readonly builds: number;
}

/**
 * Keeps each model's name, and each aggregate's repository, to one model at a
 * time. The same model may be built again while an earlier build is open.
 */
const makeClaims = Effect.map(
  Ref.make(HashMap.empty<string, Claim>()),
  (held) =>
    ({ id: owner, modelName: model }: HostedModel, key: string, message: (by: string) => string) =>
      Effect.acquireRelease(
        Effect.flatMap(
          Ref.modify(
            held,
            (claims): readonly [Option.Option<Claim>, HashMap.HashMap<string, Claim>] => {
              const claim = HashMap.get(claims, key);
              const builds = Option.match(claim, {
                onNone: () => 0,
                onSome: (each) => each.builds,
              });
              return [
                Option.filter(claim, (each) => each.owner !== owner),
                Option.exists(claim, (each) => each.owner !== owner)
                  ? claims
                  : HashMap.set(claims, key, { owner, model, builds: builds + 1 }),
              ];
            },
          ),
          Option.match({
            onNone: () => Effect.void,
            onSome: (other) =>
              Effect.die(new ModelNotHostable({ model, message: message(other.model) })),
          }),
        ),
        () =>
          Ref.update(held, (claims) =>
            HashMap.modifyAt(claims, key, (claim) =>
              Option.filter(
                Option.map(claim, (each) => ({ ...each, builds: each.builds - 1 })),
                ({ builds }) => builds > 0,
              ),
            ),
          ),
      ),
);

/**
 * Alchemy Domain's `Platform` on the kernel's ports: provide it to a model's
 * `layer`. Each command runs in one transaction with the views it feeds and
 * the policies it triggers, so a read after it sees them, and a policy that
 * fails takes the command back with it (`TX-001`). Wrap several commands in
 * `Transaction.atomically` to commit them together.
 *
 * It takes one kernel aggregate for each Alchemy aggregate its models host,
 * from {@link aggregate}, whose repository keeps the state. The `Transaction`
 * it provides replaces the one it was given: open transactions with it.
 *
 * Aggregates, decisions, views and policies are hosted. A model with a saga, a
 * projection, a stream or a compaction, or with a view that is new to stored
 * history, dies with `ModelNotHostable` while its Layer is built. Alchemy does
 * not tell a platform about scheduled commands, imports and rewrites, so those
 * die when they are first used.
 *
 * @example
 * ```ts
 * import * as Domain from "@alchemy.run/domain"
 * import { Transaction } from "@thomasfosterau/effect-domain"
 * import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * class Deposited extends Domain.Event("Deposited", { amount: Schema.Int }) {}
 * class Deposit extends Domain.Command("Deposit", {
 *   input: { id: Schema.String, amount: Schema.Int },
 *   events: [Deposited],
 *   rejects: [],
 * }) {}
 * class Account extends Domain.Aggregate("Account", {
 *   id: Schema.String,
 *   state: Schema.Struct({ balance: Schema.Int }),
 *   initial: { balance: 0 },
 *   commands: [Deposit],
 *   keyOf: (command) => command.id,
 *   decide: { Deposit: (_, { amount }) => [new Deposited({ amount })] },
 *   evolve: { Deposited: (state, { amount }) => ({ balance: state.balance + amount }) },
 * }) {}
 * class Bank extends Domain.Model("Bank", { aggregates: [Account] }) {}
 *
 * const Accounts = DomainPlatform.aggregate(Account)
 * const BankLive = Bank.layer(Layer.empty).pipe(
 *   Layer.provideMerge(DomainPlatform.layer([Accounts])),
 *   Layer.provideMerge(Layer.mergeAll(Testing.repository(Accounts), Testing.domainStore)),
 *   Layer.provideMerge(Testing.layer),
 * )
 *
 * const program = Effect.gen(function* () {
 *   const accounts = yield* Account
 *   yield* Transaction.atomically(
 *     Effect.andThen(
 *       accounts.send(new Deposit({ id: "a-1", amount: 30 })),
 *       accounts.send(new Deposit({ id: "a-1", amount: 12 })),
 *     ),
 *   )
 *   const { balance } = yield* accounts.get("a-1")
 *   strictEqual(balance, 42)
 * })
 *
 * Effect.runPromise(program.pipe(Effect.provide(BankLive)))
 * ```
 *
 * @category layers
 * @since 0.3.0
 */
export const layer = <const A extends ReadonlyArray<AnyAggregate>>(
  aggregates: A,
  options: Options = {},
): Layer.Layer<
  Platform | Transaction | SecureRandom.SecureRandom,
  never,
  Transaction | Outbox | DomainStore | RepositoriesOf<A[number]>
> =>
  Layer.merge(
    SecureRandom.layerWebCrypto,
    // SAFETY: the only services it takes besides the ports are the repositories of
    // `aggregates`, which erasing their types left without their names.
    Layer.effectContext(
      Effect.gen(function* () {
        const given = yield* Transaction;
        const committed = yield* DomainStore;
        const staged = given.staged === true;
        const stored = yield* Effect.forEach(
          aggregates,
          (each) => {
            // SAFETY: `AnyAggregate` is a kernel aggregate with its types erased; `aggregate` made it.
            const erased = each as unknown as Host.Stored["aggregate"];
            return Effect.map(erased.Repository, (repository): readonly [string, Host.Stored] => [
              each.name,
              {
                aggregate: erased,
                repository: staged ? repositoryWithCopies(each.name, repository) : repository,
              },
            ]);
          },
          { concurrency: 1 },
        );
        const transaction = framed(given);
        const claim = yield* makeClaims;
        const backend: Host.Backend = {
          transaction,
          store: staged ? withCopies(committed) : committed,
          outbox: yield* Outbox,
          stored: Record.fromEntries(stored),
          attempts: Math.max(1, options.attempts ?? 3),
          maxDepth: options.maxDepth ?? 16,
          pollInterval: options.pollInterval ?? "1 second",
        };

        return Context.make(Transaction, transaction).pipe(
          Context.add(
            Platform,
            Platform.of({
              model: Effect.fnUntraced(function* (hosted) {
                const { modelName, sagas } = hosted;
                if (Array.isReadonlyArrayNonEmpty(sagas)) {
                  return yield* Effect.die(
                    new ModelNotHostable({
                      model: modelName,
                      message: `it has sagas (${Array.join(sagas, ", ")}), which are not supported yet`,
                    }),
                  );
                }
                yield* claim(
                  hosted,
                  `model/${modelName}`,
                  () => "another model of the same name is already hosted",
                );
                const scope = yield* Effect.scope;

                return Host.makeModel(backend, modelName, (name) =>
                  Scope.provide(
                    claim(
                      hosted,
                      `aggregate/${name}`,
                      (by) =>
                        `${name} is already hosted by ${by}, and its repository holds one model's instances`,
                    ),
                    scope,
                  ),
                );
              }),
              keys: Effect.die(
                new ModelNotHostable({
                  model: "",
                  message: "a Vault's keys are not supported yet",
                }),
              ),
            }),
          ),
        );
      }),
    ) as unknown as Layer.Layer<
      Platform | Transaction,
      never,
      Transaction | Outbox | DomainStore | RepositoriesOf<A[number]>
    >,
  );

/**
 * Turn a conflict or a backend failure back into a typed failure. An Alchemy
 * client fails only with its command's rejections, so a `VersionConflict` or
 * a `TransientFailure` that is left once the platform's own attempts are spent,
 * or that happened in a transaction you opened, arrives as a defect. Wrap the
 * outermost effect, your `Transaction.atomically` included, and retry it.
 *
 * @example
 * ```ts
 * import { VersionConflict } from "@thomasfosterau/effect-domain/Errors"
 * import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform"
 * import * as Effect from "effect/Effect"
 * import { strictEqual } from "node:assert"
 *
 * const lost = Effect.die(new VersionConflict({ aggregate: "Account", id: "a-1" }))
 * const failure = Effect.runSync(Effect.flip(DomainPlatform.surfaceFailures(lost)))
 * strictEqual(failure._tag, "VersionConflict")
 * ```
 *
 * @category combinators
 * @since 0.3.0
 */
export const surfaceFailures: <A, E, R>(
  effect: Effect.Effect<A, E, R>,
) => Effect.Effect<A, E | VersionConflict | TransientFailure, R> = Host.surfaceFailures;
