/**
 * Plain Alchemy Domain models: nothing here knows of the kernel, a transaction
 * or a table. `Bank` covers each kind of member the platform hosts.
 */
import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export class Deposited extends Domain.Event("Deposited", { amount: Schema.Int }) {}
class Withdrawn extends Domain.Event("Withdrawn", { amount: Schema.Int }) {}
export class Adjusted extends Domain.Event("Adjusted", { balance: Schema.Int }) {}
class Assigned extends Domain.Event("Assigned", { owner: Schema.String }) {}

export class Insufficient extends Domain.Rejection("Insufficient", { balance: Schema.Int }) {}

export class Deposit extends Domain.Command("Deposit", {
  input: { id: Schema.String, amount: Schema.Int },
  events: [Deposited],
  rejects: [],
  reply: { balance: Schema.Int },
}) {}
export class Withdraw extends Domain.Command("Withdraw", {
  input: { id: Schema.String, amount: Schema.Int },
  events: [Withdrawn],
  rejects: [Insufficient],
}) {}
/** Its `decide` forgets the aggregate's invariant. */
export class Adjust extends Domain.Command("Adjust", {
  input: { id: Schema.String, balance: Schema.Int },
  events: [Adjusted],
  rejects: [],
}) {}
/** Its `decide` forgets the aggregate's transition. */
export class Assign extends Domain.Command("Assign", {
  input: { id: Schema.String, owner: Schema.String },
  events: [Assigned],
  rejects: [],
}) {}
/** Moves `amount`, less what `skim` keeps from the receiver. */
export class Transfer extends Domain.Command("Transfer", {
  input: { from: Schema.String, to: Schema.String, amount: Schema.Int, skim: Schema.Int },
  events: [Withdrawn, Deposited],
  rejects: [Insufficient],
}) {}
/** Takes from one account if the two together cover it: reads both, writes one. */
export class Draw extends Domain.Command("Draw", {
  input: { from: Schema.String, cover: Schema.String, amount: Schema.Int },
  events: [Adjusted],
  rejects: [Insufficient],
}) {}

export class Account extends Domain.Aggregate("Account", {
  id: Schema.String,
  state: Schema.Struct({ balance: Schema.Int, owner: Schema.Option(Schema.String) }),
  initial: { balance: 0, owner: Option.none() },
  invariants: { NeverFarOverdrawn: ({ balance }) => balance >= -100 },
  transitions: {
    KeepsItsOwner: ({ before, after }) =>
      Effect.succeed(
        Option.match(before.owner, {
          onNone: () => true,
          onSome: (owner) => Option.contains(after.owner, owner),
        }),
      ),
  },
  commands: [Deposit, Withdraw, Adjust, Assign],
  keyOf: ({ id }) => id,
  decide: {
    Deposit: (_, { amount }) => (amount === 0 ? [] : [new Deposited({ amount })]),
    Withdraw: ({ balance }, { amount }) =>
      amount > balance ? new Insufficient({ balance }) : [new Withdrawn({ amount })],
    Adjust: (_, { balance }) => [new Adjusted({ balance })],
    Assign: (_, { owner }) => [new Assigned({ owner })],
  },
  evolve: {
    Deposited: (state, { amount }) => ({ ...state, balance: state.balance + amount }),
    Withdrawn: (state, { amount }) => ({ ...state, balance: state.balance - amount }),
    Adjusted: (state, { balance }) => ({ ...state, balance }),
    Assigned: (state, { owner }) => ({ ...state, owner: Option.some(owner) }),
  },
  reply: { Deposit: ({ balance }) => ({ balance }) },
}) {}

export class Transfers extends Domain.Decision(Transfer, {
  reads: { from: Account, to: Account },
  keyOf: ({ from, to }) => ({ from, to }),
  decide: ({ from, to }, { amount, skim }) => {
    if (amount > from.state.balance) {
      return new Insufficient({ balance: from.state.balance });
    }
    return amount === 0
      ? []
      : [
          from.record(new Withdrawn({ amount })),
          to.record(new Deposited({ amount: amount - skim })),
        ];
  },
  transitions: {
    MoneyIsConserved: ({ before, after }) =>
      before.from.balance + before.to.balance === after.from.balance + after.to.balance,
  },
}) {}

export class Draws extends Domain.Decision(Draw, {
  reads: { from: Account, cover: Account },
  keyOf: ({ from, cover }) => ({ from, cover }),
  decide: ({ from, cover }, { amount }) =>
    from.state.balance + cover.state.balance < amount
      ? new Insufficient({ balance: from.state.balance })
      : [from.record(new Adjusted({ balance: from.state.balance - amount }))],
}) {}

class LargeWithdrawal extends Domain.Event("LargeWithdrawal", { amount: Schema.Int }) {}

/** One key per account, emitting an event of its own. */
export class Summary extends Domain.View("Summary", {
  from: [Account],
  key: Account,
  state: Schema.Struct({ deposits: Schema.Int, withdrawals: Schema.Int }),
  initial: { deposits: 0, withdrawals: 0 },
  evolve: {
    Deposited: (state) => ({ ...state, deposits: state.deposits + 1 }),
    Withdrawn: (state) => ({ ...state, withdrawals: state.withdrawals + 1 }),
  },
  events: [LargeWithdrawal],
  emit: {
    Withdrawn: ({ amount }) => (amount >= 50 ? new LargeWithdrawal({ amount }) : []),
  },
}) {}

/** One key for every account, fed by another view. */
export class Alerts extends Domain.View("Alerts", {
  from: [Summary],
  key: Schema.String,
  keyOf: { LargeWithdrawal: () => "all" },
  state: Schema.Struct({ amounts: Schema.Array(Schema.Int) }),
  initial: { amounts: [] },
  evolve: { LargeWithdrawal: ({ amounts }, { amount }) => ({ amounts: [...amounts, amount] }) },
}) {}

/** What a withdrawal of `amount` makes the {@link Fees} policy do instead of charging. */
export const unlucky = 13;

/** Every withdrawal pays 1 into the account "fees", except the unlucky one, which breaks. */
class Fees extends Domain.Policy("Fees", { from: Account, on: [Withdrawn] }) {}
export const FeesLive = Fees.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;

    return Effect.fn(function* ({ event }) {
      if (event.amount === unlucky) {
        return yield* Effect.die("the policy broke");
      }
      return yield* accounts.send(new Deposit({ id: "fees", amount: 1 }));
    });
  }),
);

export class Bank extends Domain.Model("Bank", {
  aggregates: [Account],
  decisions: [Transfers, Draws],
  views: [Summary, Alerts],
  policies: [Fees],
}) {}

export class EmailTaken extends Domain.Rejection("EmailTaken", { email: Schema.String }) {}
class Registered extends Domain.Event("Registered", { email: Schema.String }) {}
export class Register extends Domain.Command("Register", {
  input: { id: Schema.String, email: Schema.String },
  events: [Registered],
  rejects: [EmailTaken],
}) {}
/** Another command that sets the email, without declaring the rejection. */
export class ChangeEmail extends Domain.Command("ChangeEmail", {
  input: { id: Schema.String, email: Schema.String },
  events: [Registered],
  rejects: [],
}) {}

/** Its email is unique, which only the database can check. */
export class User extends Domain.Aggregate("User", {
  id: Schema.String,
  state: Schema.Struct({ email: Schema.String }),
  initial: { email: "" },
  commands: [Register, ChangeEmail],
  keyOf: ({ id }) => id,
  decide: {
    Register: (_, { email }) => [new Registered({ email })],
    ChangeEmail: (_, { email }) => [new Registered({ email })],
  },
  evolve: { Registered: (_, { email }) => ({ email }) },
}) {}
export class Directory extends Domain.Model("Directory", { aggregates: [User] }) {}
