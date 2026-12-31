/** What only the kernel's platform does: what it refuses to host, and its limits. */
import * as Domain from "@alchemy.run/domain";
import { Platform } from "@alchemy.run/domain/Platform";
import { it } from "@effect/vitest";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import {
  ModelNotHostable,
  RuleBroken,
  TransientFailure,
  VersionConflict,
} from "@thomasfosterau/effect-domain/Errors";
import { ReactionDepthExceeded } from "@thomasfosterau/effect-domain/Policy";
import * as Tenancy from "@thomasfosterau/effect-domain/Tenancy";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import * as Cause from "effect/Cause";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { describe, expect } from "vite-plus/test";
import { Accounts, Users } from "./DomainPlatform.suite.ts";
import * as Bank from "./fixtures/Bank.ts";

const defectOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Option.flatMap(Exit.getCause(exit), (cause) => Result.getSuccess(Cause.findDefect(cause)));

/** The ports, with `given` accounts already stored. */
const ports = (
  given: Testing.RepositoryOptions<string, typeof Bank.Account.definition.state.Type>["given"] = [],
  backend: typeof Testing.layer = Testing.layer,
) =>
  Layer.mergeAll(
    Testing.repository(Accounts, { given }),
    Testing.repository(Users),
    Testing.domainStore,
  ).pipe(Layer.provideMerge(Layer.fresh(backend)));

const hosting = (options: DomainPlatform.Options = {}) =>
  DomainPlatform.layer([Accounts, Users], { pollInterval: "5 millis", ...options });

const BankLive = Bank.Bank.layer(Bank.FeesLive);

/** Why the platform would not host `model`. */
const refusal = <A, E, R>(model: Layer.Layer<A, E, R | Platform | SecureRandom.SecureRandom>) =>
  Layer.build(model).pipe(
    Effect.provide(Layer.provideMerge(hosting(), ports())),
    Effect.exit,
    Effect.map(defectOf),
    Effect.map(Option.filter(Schema.is(ModelNotHostable))),
    Effect.map(Option.map(({ model: name, message }) => `${name}: ${message}`)),
  );

class Audited extends Domain.Projection("Audited", {
  from: [Bank.Account],
  key: Bank.Account,
  on: [Bank.Deposited],
}) {}
class Roll extends Domain.Compaction("Roll", {
  of: Bank.Account,
  rollup: ({ balance }) => [new Bank.Adjusted({ balance })],
}) {}

describe("a model with a part that is not supported is refused when it is built", () => {
  it.effect("a projection", () =>
    Effect.gen(function* () {
      class Model extends Domain.Model("Projecting", {
        aggregates: [Bank.Account],
        projections: [Audited],
      }) {}
      const live = Audited.toLayer(Effect.succeed(() => Effect.void));
      expect(yield* refusal(Model.layer(live))).toEqual(
        Option.some("Projecting: Audited is a projection, which is not supported yet"),
      );
    }),
  );

  it.effect("a stream", () =>
    Effect.gen(function* () {
      class Card extends Domain.Stream("Card", { key: Bank.Account, entries: [Bank.Deposited] }) {}
      class Cards extends Domain.Projection("Cards", {
        from: [Bank.Account],
        key: Bank.Account,
        on: [Bank.Deposited],
        writes: [Card],
      }) {}
      class Model extends Domain.Model("Streaming", {
        aggregates: [Bank.Account],
        streams: [Card],
        projections: [Cards],
      }) {}
      const live = Cards.toLayer(Effect.succeed(() => Effect.void));
      expect(yield* refusal(Model.layer(live))).toEqual(
        Option.some("Streaming: Card is a stream, which is not supported yet"),
      );
    }),
  );

  it.effect("a saga", () =>
    Effect.gen(function* () {
      const { model } = yield* Platform;
      // As Alchemy asks, which would also want a workflow engine.
      const hosted = { modelName: "Processing", id: {}, sagas: ["Close"], legacyData: true };
      expect(defectOf(yield* Effect.exit(model(hosted)))).toEqual(
        Option.some(
          new ModelNotHostable({
            model: "Processing",
            message: "it has sagas (Close), which are not supported yet",
          }),
        ),
      );
    }).pipe(Effect.provide(Layer.provide(hosting(), ports()))),
  );

  it.effect("a compaction", () =>
    Effect.gen(function* () {
      class Model extends Domain.Model("Compacting", {
        aggregates: [Bank.Account],
        compactions: [Roll],
      }) {}
      const live = Roll.toLayer(Effect.succeed(() => Effect.void));
      expect(yield* refusal(Model.layer(live))).toEqual(
        Option.some("Compacting: Account has a compaction, which is not supported yet"),
      );
    }),
  );

  it.effect("a stamped field", () =>
    Effect.gen(function* () {
      class Note extends Domain.Aggregate("Note", {
        id: Schema.String,
        state: Schema.Struct({ ...Tenancy.fields, balance: Schema.Int }),
        initial: { tenantId: "", balance: 0 },
        commands: [Bank.Deposit],
        keyOf: ({ id }) => id,
        decide: { Deposit: (_, { amount }) => [new Bank.Deposited({ amount })] },
        evolve: { Deposited: (state) => state },
        reply: { Deposit: ({ balance }) => ({ balance }) },
      }) {}
      class Model extends Domain.Model("Stamped", { aggregates: [Note] }) {}
      const Notes = DomainPlatform.aggregate(Note);
      const built = yield* Layer.build(Model.layer(Layer.empty)).pipe(
        Effect.provide(
          DomainPlatform.layer([Notes]).pipe(
            Layer.provide([Testing.repository(Notes), Testing.domainStore]),
            Layer.provide(Testing.layer),
          ),
        ),
        Effect.exit,
      );
      expect(defectOf(built)).toMatchObject(
        Option.some({
          message:
            "Note has stamped fields (tenantId), which only a type's instance has filled: declare it with DomainOntology",
        }),
      );
    }),
  );

  it.effect("an aggregate the platform was not given, or another of its name", () =>
    Effect.gen(function* () {
      const aggregateNamed = <const Name extends string>(name: Name) =>
        class extends Domain.Aggregate(name, {
          id: Schema.String,
          state: Schema.Struct({ balance: Schema.Int }),
          initial: { balance: 0 },
          commands: [Bank.Adjust],
          keyOf: ({ id }) => id,
          decide: { Adjust: (_, { balance }) => [new Bank.Adjusted({ balance })] },
          evolve: { Adjusted: (_, { balance }) => ({ balance }) },
        }) {};
      class Unknown extends aggregateNamed("Unknown") {}
      class Account extends aggregateNamed("Account") {}
      class Absent extends Domain.Model("Absent", { aggregates: [Unknown] }) {}
      class Other extends Domain.Model("Other", { aggregates: [Account] }) {}
      expect(yield* refusal(Absent.layer(Layer.empty))).toEqual(
        Option.some("Absent: Unknown is not one of the aggregates given to the platform"),
      );
      expect(yield* refusal(Other.layer(Layer.empty))).toEqual(
        Option.some("Other: the platform was given another aggregate named Account"),
      );
    }),
  );

  it.effect("an aggregate, or a model's name, that another model holds", () =>
    Effect.gen(function* () {
      class Second extends Domain.Model("Second", { aggregates: [Bank.Account] }) {}
      class Twin extends Domain.Model("Bank", { aggregates: [Bank.User] }) {}
      expect(yield* refusal(Second.layer(Layer.empty).pipe(Layer.provideMerge(BankLive)))).toEqual(
        Option.some(
          "Second: Account is already hosted by Bank, and its repository holds one model's instances",
        ),
      );
      expect(yield* refusal(Twin.layer(Layer.empty).pipe(Layer.provideMerge(BankLive)))).toEqual(
        Option.some("Bank: another model of the same name is already hosted"),
      );
    }),
  );

  it.effect("a view that is new to recorded events, which it would never see", () =>
    Effect.gen(function* () {
      class Before extends Domain.Model("Growing", { aggregates: [Bank.Account] }) {}
      class After extends Domain.Model("Growing", {
        aggregates: [Bank.Account],
        views: [Bank.Summary],
      }) {}
      const deploy = <A, E>(live: Layer.Layer<A, E, Platform | SecureRandom.SecureRandom>) =>
        Effect.exit(Effect.scoped(Layer.build(live)));
      const exits = yield* Effect.gen(function* () {
        const empty = yield* deploy(After.layer(Layer.empty));
        const without = yield* deploy(Before.layer(Layer.empty));
        yield* Effect.flatMap(Bank.Account, (accounts) =>
          accounts.send(new Bank.Deposit({ id: "a", amount: 1 })),
        ).pipe(Effect.provide(Before.layer(Layer.empty)));

        const late = yield* deploy(After.layer(Layer.empty));
        const again = yield* deploy(Before.layer(Layer.empty));

        return { empty, without, late, again };
      }).pipe(Effect.provide(Layer.provideMerge(hosting(), ports())));
      expect(Record.map(exits, Exit.isSuccess)).toEqual({
        empty: true,
        without: true,
        late: false,
        again: true,
      });
      expect(defectOf(exits.late)).toMatchObject(
        Option.some({ _tag: "ModelNotHostable", model: "Growing" }),
      );
    }),
  );
});

describe("a hosted model", () => {
  const bank = (...given: Parameters<typeof ports>) =>
    BankLive.pipe(Layer.provideMerge(hosting()), Layer.provideMerge(ports(...given)));

  it.effect("takes over an instance stored before it, starting its event count", () =>
    Effect.gen(function* () {
      const accounts = yield* Bank.Account;
      expect((yield* accounts.get("old")).balance).toBe(40);
      const receipt = yield* accounts.send(new Bank.Deposit({ id: "old", amount: 2 }));
      expect([receipt.version, receipt.reply.balance]).toEqual([1, 42]);
    }).pipe(Effect.provide(bank([["old", { balance: 40, owner: Option.none() }]]))),
  );

  it.effect(
    "refuses every command on stored state that breaks a rule until one repairs it (RULE-001)",
    () =>
      Effect.gen(function* () {
        const accounts = yield* Bank.Account;
        const still = yield* Effect.exit(
          accounts.send(new Bank.Deposit({ id: "bad", amount: 10 })),
        );
        expect(Option.exists(defectOf(still), Schema.is(RuleBroken))).toBe(true);
        yield* accounts.send(new Bank.Adjust({ id: "bad", balance: 0 }));
        expect(
          (yield* accounts.send(new Bank.Deposit({ id: "bad", amount: 10 }))).reply.balance,
        ).toBe(10);
      }).pipe(Effect.provide(bank([["bad", { balance: -500, owner: Option.none() }]]))),
  );

  it.effect("records its events in the outbox with the command that made them (AGG-002)", () =>
    Effect.gen(function* () {
      const accounts = yield* Bank.Account;
      yield* accounts.send(new Bank.Deposit({ id: "a", amount: 5 }));
      yield* Effect.exit(accounts.send(new Bank.Withdraw({ id: "a", amount: 6 })));
      expect(yield* Testing.recorded).toMatchObject([
        { aggregate: "Account", id: "a", events: [{ _tag: "Deposited", payload: { amount: 5 } }] },
      ]);
    }).pipe(Effect.provide(bank())),
  );

  it.effect("dies when a command is scheduled", () =>
    Effect.gen(function* () {
      const accounts = yield* Bank.Account;
      const scheduled = yield* Effect.exit(
        accounts.schedule(new Bank.Deposit({ id: "a", amount: 5 }), { after: "1 minute" }),
      );
      expect(Option.exists(defectOf(scheduled), Schema.is(ModelNotHostable))).toBe(true);
    }).pipe(Effect.provide(bank())),
  );

  it.live("follows a view as commands change it", () =>
    Effect.gen(function* () {
      const accounts = yield* Bank.Account;
      const view = yield* Bank.Summary;
      const key = Bank.Account.ref("a");
      const watching = yield* view
        .watch(key)
        .pipe(
          Stream.filterMap(Option.match({ onNone: () => Result.failVoid, onSome: Result.succeed })),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkChild,
        );
      yield* accounts.send(new Bank.Deposit({ id: "a", amount: 5 }));
      yield* view.waitFor(key, { deposits: 1 }, { timeout: "2 seconds" });
      yield* Effect.sleep("30 millis");
      yield* accounts.send(new Bank.Deposit({ id: "a", amount: 5 }));
      expect((yield* Fiber.join(watching)).map(({ deposits }) => deposits)).toEqual([1, 2]);
    }).pipe(Effect.provide(bank())),
  );

  it.effect("stops a policy that triggers itself (Policy)", () =>
    Effect.gen(function* () {
      class Echo extends Domain.Policy("Echo", { from: Bank.Account, on: [Bank.Deposited] }) {}
      const EchoLive = Echo.toLayer(
        Effect.gen(function* () {
          const accounts = yield* Bank.Account;

          return () => accounts.send(new Bank.Deposit({ id: "a", amount: 1 }));
        }),
      );
      class Loop extends Domain.Model("Loop", { aggregates: [Bank.Account], policies: [Echo] }) {}
      yield* Effect.gen(function* () {
        const accounts = yield* Bank.Account;
        const sent = yield* Effect.exit(accounts.send(new Bank.Deposit({ id: "a", amount: 1 })));
        expect(defectOf(sent)).toEqual(
          Option.some(new ReactionDepthExceeded({ maxDepth: 4, aggregate: "Account" })),
        );
        expect((yield* accounts.get("a")).balance).toBe(0);
      }).pipe(
        Effect.provide(
          Loop.layer(EchoLive).pipe(
            Layer.provide(hosting({ maxDepth: 4 })),
            Layer.provide(ports()),
          ),
        ),
      );
    }),
  );

  it.effect("dies in a staged transaction it could not keep its own writes for (TX-004)", () =>
    Effect.gen(function* () {
      const backend = yield* Layer.build(ports([], Testing.layerStaged()));
      const accounts = yield* Layer.build(
        BankLive.pipe(Layer.provide(hosting()), Layer.provide(Layer.succeedContext(backend))),
      ).pipe(
        Effect.flatMap((context) => Effect.provideContext(Effect.service(Bank.Account), context)),
      );
      const sent = yield* Transaction.atomically(
        accounts.send(new Bank.Deposit({ id: "a", amount: 1 })),
      ).pipe(Effect.provideContext(backend), Effect.exit);
      expect(Option.map(defectOf(sent), String)).toEqual(
        Option.some(
          "a staged transaction that uses a hosted model must be opened with DomainPlatform's Transaction",
        ),
      );
    }),
  );
});

describe("surfaceFailures", () => {
  it.effect("fails with a conflict that arrived as a defect, and leaves the rest", () =>
    Effect.gen(function* () {
      const conflict = new VersionConflict({ aggregate: "Account", id: "a" });
      const transient = new TransientFailure({ message: "busy" });
      const surfaced = <A, E>(effect: Effect.Effect<A, E>) =>
        Effect.exit(DomainPlatform.surfaceFailures(effect));
      expect(yield* surfaced(Effect.die(conflict))).toEqual(Exit.fail(conflict));
      expect(yield* surfaced(Effect.die(transient))).toEqual(Exit.fail(transient));
      expect(yield* surfaced(Effect.die("a bug"))).toEqual(Exit.die("a bug"));
      expect(yield* surfaced(Effect.fail("refused"))).toEqual(Exit.fail("refused"));
      expect(yield* surfaced(Effect.succeed(1))).toEqual(Exit.succeed(1));
    }),
  );
});
