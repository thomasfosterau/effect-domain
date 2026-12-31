import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import { it } from "@effect/vitest";
import { Aggregate, Audit, Decision, Errors, Tenancy } from "@thomasfosterau/effect-domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { assert, describe, expect } from "vite-plus/test";
import { AlchemyAggregate, AlchemyMessage } from "../src/index.ts";
import {
  Account,
  Deposit,
  Deposited,
  LedgerOpened,
  Ledgers,
  Open,
  OpenLedger,
  Opened,
  TooLarge,
} from "./fixtures/Accounts.ts";

const AlchemyAccount = AlchemyAggregate.make(Account, { rejects: [TooLarge] });
const AlchemyLedgers = AlchemyAggregate.make(Ledgers, { rejects: [] });
class Bank extends Domain.Model("Bank", { aggregates: [AlchemyAccount, AlchemyLedgers] }) {}

const story = Story.make(Bank, {});
const a1 = AlchemyAccount.ref("a-1");

/** `command` as `aggregate`'s Alchemy command, addressed to instance `id`. */
const addressed = <Command extends { readonly _tag: string }>(
  aggregate: {
    readonly definition: {
      readonly commands: ReadonlyArray<{
        readonly tag: string;
        new (...args: globalThis.Array<unknown>): object;
      }>;
    };
  },
  id: string,
  command: Command,
): Command & { readonly id: string } => {
  const alchemy = aggregate.definition.commands.find(({ tag }) => tag === command._tag);
  assert.isDefined(alchemy);
  // The instance Story needs, typed as the command it was made from.
  return Object.assign(new alchemy({ ...command, id }), command, { id });
};
const AlchemyOpened = AlchemyMessage.event(Opened);
const AlchemyDeposited = AlchemyMessage.event(Deposited);
const { Recorded } = AlchemyAccount;

describe("AlchemyAggregate.make", () => {
  it("keeps the aggregate's name and source, and declares the kernel's rejections", () => {
    expect(AlchemyAccount.aggregateName).toBe("Account");
    expect(AlchemyAccount.source).toBe(Account);
    const deposit = AlchemyAccount.definition.commands.find((command) => command.tag === "Deposit");
    expect(deposit?.rejects).toContain(TooLarge);
    expect(deposit?.rejects).toContain(Errors.AggregateNotFound);
  });

  it.effect("records the decided events, then the decided state", () =>
    story(
      Story.when(addressed(AlchemyAccount, "a-1", new Open({ owner: "ada" }))),
      Story.then(
        a1,
        new AlchemyOpened({ owner: "ada" }),
        new Recorded({ state: { owner: "ada", balance: 0 } }),
      ),
      Story.when(addressed(AlchemyAccount, "a-1", new Deposit({ amount: 30 }))),
      Story.then(
        a1,
        new AlchemyDeposited({ amount: 30 }),
        new Recorded({ state: { owner: "ada", balance: 30 } }),
      ),
      Story.state(a1, Option.some({ owner: "ada", balance: 30 })),
    ),
  );

  it.effect("records nothing for an unchanged decision", () =>
    story(
      Story.given(
        a1,
        new AlchemyOpened({ owner: "ada" }),
        new Recorded({ state: { owner: "ada", balance: 0 } }),
      ),
      Story.when(addressed(AlchemyAccount, "a-1", new Deposit({ amount: 0 }))),
      Story.then(a1),
    ),
  );

  it.effect("returns the handler's rejection, and records nothing", () =>
    story(
      Story.given(
        a1,
        new AlchemyOpened({ owner: "ada" }),
        new Recorded({ state: { owner: "ada", balance: 0 } }),
      ),
      Story.when(addressed(AlchemyAccount, "a-1", new Deposit({ amount: 500 }))),
      Story.rejected(new TooLarge({ max: 100 })),
      Story.then(a1),
    ),
  );

  it.effect("returns the kernel's rejections for a missing or taken instance", () =>
    story(
      Story.when(addressed(AlchemyAccount, "a-1", new Deposit({ amount: 5 }))),
      Story.rejected(new Errors.AggregateNotFound({ aggregate: "Account", id: "a-1" })),
      Story.when(addressed(AlchemyAccount, "a-1", new Open({ owner: "ada" }))),
      Story.then(
        a1,
        new AlchemyOpened({ owner: "ada" }),
        new Recorded({ state: { owner: "ada", balance: 0 } }),
      ),
      Story.when(addressed(AlchemyAccount, "a-1", new Open({ owner: "grace" }))),
      Story.rejected(new Errors.AggregateAlreadyExists({ aggregate: "Account", id: "a-1" })),
    ),
  );

  it.effect("stamps with Alchemy's clock and the actor and tenant its sender provides", () =>
    Effect.gen(function* () {
      const at = DateTime.makeUnsafe("2026-01-02T09:00:00Z");
      const expected = yield* Aggregate.decide(
        Ledgers,
        "l-1",
        new OpenLedger({ name: "Petty cash" }),
        Option.none(),
        { at, actor: Option.some("ada"), tenant: Option.some("acme") },
      );
      assert(!Decision.isUnchanged(expected), "a create is never unchanged");
      expect(expected.state.fields).toMatchObject({ tenantId: "acme", createdAt: at });
      const l1 = AlchemyLedgers.ref("l-1");
      yield* story(
        Story.clock(at),
        Story.provide(Audit.CurrentActor, { id: "ada" }),
        Story.provide(Tenancy.CurrentTenant, { id: "acme" }),
        Story.when(addressed(AlchemyLedgers, "l-1", new OpenLedger({ name: "Petty cash" }))),
        Story.then(
          l1,
          new (AlchemyMessage.event(LedgerOpened))({ name: "Petty cash" }),
          new AlchemyLedgers.Recorded({ state: expected.state }),
        ),
      );
    }),
  );

  it("predicts a command's outcome locally, as the server would decide it", () => {
    const now = DateTime.makeUnsafe(0);
    const accepted = AlchemyAccount.predict(
      Option.none(),
      addressed(AlchemyAccount, "a-1", new Open({ owner: "ada" })),
      { now },
    );
    expect(accepted).toMatchObject({
      _tag: "Accepted",
      state: Option.some({ owner: "ada", balance: 0 }),
    });
    const rejected = AlchemyAccount.predict(
      Option.some({ owner: "ada", balance: 0 }),
      addressed(AlchemyAccount, "a-1", new Deposit({ amount: 500 })),
      { now },
    );
    expect(rejected).toMatchObject({ _tag: "Rejected", rejection: new TooLarge({ max: 100 }) });
  });

  it("throws DeclarationError for a message schema without fields", () => {
    const Bare = Aggregate.make("Bare", {
      id: Schema.String,
      state: Schema.Struct({}),
      events: [],
    }).creates(
      Schema.declare((input): input is { readonly _tag: "Make" } =>
        Predicate.isTagged(input, "Make"),
      ),
      () => Effect.succeed(Decision.accept({}, [])),
    );
    expect(() => AlchemyAggregate.make(Bare, { rejects: [] })).toThrow(Errors.DeclarationError);
  });
});
