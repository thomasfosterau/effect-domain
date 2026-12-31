/**
 * The contract every host of an Alchemy model keeps, run on Alchemy's own
 * in-memory platform and on the kernel's over each backend, and what the
 * kernel's adds to it: one transaction.
 */
import type { Platform } from "@alchemy.run/domain/Platform";
import { it } from "@effect/vitest";
import * as Transaction from "@thomasfosterau/effect-domain/Transaction";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import { ConstraintViolated, RuleBroken } from "@thomasfosterau/effect-domain/Errors";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect } from "vite-plus/test";
import * as Bank from "./fixtures/Bank.ts";

/** The kernel's side of the fixtures' aggregates, for a backend to store. */
export const Accounts = DomainPlatform.aggregate(Bank.Account);
const emailTaken = (
  _: ConstraintViolated,
  { state }: { readonly state: { readonly email: string } },
) => new Bank.EmailTaken({ email: state.email });
export const Users = DomainPlatform.aggregate(Bank.User)
  .onConstraint("users_email_unique", emailTaken)
  // What SQLite calls it.
  .onConstraint("users.email", emailTaken);

const balances = (...ids: ReadonlyArray<string>) =>
  Effect.flatMap(Bank.Account, (accounts) =>
    Effect.forEach(ids, (id) => Effect.map(accounts.get(id), ({ balance }) => balance), {
      concurrency: 1,
    }),
  );
const deposit = (id: string, amount: number, options: { readonly commandId?: string } = {}) =>
  Effect.flatMap(Bank.Account, (accounts) =>
    accounts.send(new Bank.Deposit({ id, amount }), options),
  );
const withdraw = (id: string, amount: number) =>
  Effect.flatMap(Bank.Account, (accounts) => accounts.send(new Bank.Withdraw({ id, amount })));
const transfer = (from: string, to: string, amount: number, commandId?: string) =>
  Effect.flatMap(Bank.Transfers, (transfers) =>
    transfers.send(new Bank.Transfer({ from, to, amount, skim: 0 }), {
      ...(commandId !== undefined && { commandId }),
    }),
  );
const summary = (id: string) =>
  Effect.flatMap(Bank.Summary, (view) => view.get(Bank.Account.ref(id)));
const alerts = Effect.flatMap(Bank.Alerts, (view) => view.get("all"));

const BankLive = Bank.Bank.layer(Bank.FeesLive);
const DirectoryLive = Bank.Directory.layer(Layer.empty);
type BankMembers = Layer.Success<typeof BankLive>;
type Members = BankMembers | Layer.Success<typeof DirectoryLive>;

const defectOf = <A, E>(exit: Exit.Exit<A, E>) =>
  Option.flatMap(Exit.getCause(exit), (cause) => Result.getSuccess(Cause.findDefect(cause)));

interface Host<E> {
  /** A platform with nothing stored, its polling interval short. */
  readonly platform: Layer.Layer<Platform | SecureRandom.SecureRandom, E>;
  /** Waits until every view and policy has run. */
  readonly settle: Effect.Effect<void>;
}

/** What holds on any platform once its deliveries have run. */
export const contract = <E>(make: () => Host<E>) => {
  const on = <A, E2>(body: (settle: Effect.Effect<void>) => Effect.Effect<A, E2, BankMembers>) =>
    Effect.suspend(() => {
      const { platform, settle } = make();
      return body(settle).pipe(Effect.provide(BankLive.pipe(Layer.provide(platform))));
    });

  it.live("answers a command with its version, events and reply", () =>
    on(() =>
      Effect.gen(function* () {
        yield* deposit("a", 30);
        const receipt = yield* deposit("a", 12);
        expect(receipt.stream).toBe("Account/a");
        expect(receipt.version).toBe(2);
        expect(receipt.events).toEqual([new Bank.Deposited({ amount: 12 })]);
        expect(receipt.reply).toEqual({ balance: 42 });
        expect(yield* balances("a", "never")).toEqual([42, 0]);
      }),
    ),
  );

  it.live("refuses a command with its rejection, and records nothing", () =>
    on((settle) =>
      Effect.gen(function* () {
        yield* deposit("a", 10);
        const refused = yield* Effect.flip(withdraw("a", 11));
        expect(refused).toEqual(new Bank.Insufficient({ balance: 10 }));
        yield* settle;
        expect(yield* balances("a", "fees")).toEqual([10, 0]);
        expect((yield* deposit("a", 1)).version).toBe(2);
      }),
    ),
  );

  it.live("accepts a command that records nothing, at the version it met", () =>
    on(() =>
      Effect.gen(function* () {
        yield* deposit("a", 10);
        const receipt = yield* deposit("a", 0, { commandId: "none" });
        expect([receipt.version, receipt.events]).toEqual([1, []]);
        yield* deposit("a", 5);
        expect((yield* deposit("a", 0, { commandId: "none" })).version).toBe(1);
      }),
    ),
  );

  it.live("applies a command id once, and answers it again with the first receipt", () =>
    on(() =>
      Effect.gen(function* () {
        const first = yield* deposit("a", 10, { commandId: "once" });
        yield* deposit("a", 1);
        const again = yield* deposit("a", 10, { commandId: "once" });
        expect(again).toEqual(first);
        const reused = yield* Effect.flip(deposit("a", 11, { commandId: "once" }));
        expect(reused._tag).toBe("CommandIdReused");
        expect(yield* balances("a")).toEqual([11]);
      }),
    ),
  );

  it.live("commits a decision on every instance it records on, once per command id", () =>
    on((settle) =>
      Effect.gen(function* () {
        yield* deposit("a", 100);
        const first = yield* transfer("a", "b", 30, "move");
        expect(first.commits).toEqual([
          { stream: "Account/a", version: 2 },
          { stream: "Account/b", version: 1 },
        ]);
        expect(yield* transfer("a", "b", 30, "move")).toEqual(first);
        expect(yield* Effect.flip(transfer("a", "b", 71))).toEqual(
          new Bank.Insufficient({ balance: 70 }),
        );
        expect((yield* transfer("a", "b", 0)).events).toEqual([]);
        yield* settle;
        expect(yield* balances("a", "b", "fees")).toEqual([70, 30, 1]);
      }),
    ),
  );

  it.live("records on one instance a decision names twice", () =>
    on(() =>
      Effect.gen(function* () {
        yield* deposit("a", 10);
        expect((yield* transfer("a", "a", 4)).events).toHaveLength(2);
        expect(yield* balances("a")).toEqual([10]);
      }),
    ),
  );

  it.live("feeds views and the views they feed, in order, and runs policies", () =>
    on((settle) =>
      Effect.gen(function* () {
        yield* deposit("a", 200);
        yield* withdraw("a", 50);
        yield* withdraw("a", 20);
        yield* deposit("b", 60);
        yield* withdraw("b", 60);
        yield* settle;
        expect(yield* summary("a")).toEqual(Option.some({ deposits: 1, withdrawals: 2 }));
        expect(yield* summary("fees")).toEqual(Option.some({ deposits: 3, withdrawals: 0 }));
        expect(yield* summary("never")).toEqual(Option.none());
        expect(yield* alerts).toEqual(Option.some({ amounts: [50, 60] }));
        expect(yield* balances("a", "b", "fees")).toEqual([130, 0, 3]);
      }),
    ),
  );

  it.live("lists and follows what a view emitted", () =>
    on((settle) =>
      Effect.gen(function* () {
        const view = yield* Bank.Summary;
        yield* deposit("a", 500);
        yield* Effect.forEach([50, 60, 70], (amount) => withdraw("a", amount), { concurrency: 1 });
        yield* settle;
        const key = Bank.Account.ref("a");
        const page = yield* view.list(key, { order: "desc", take: 2 });
        expect(page.entries.map(({ event }) => event.amount)).toEqual([70, 60]);
        const followed = yield* view
          .events(key, { after: 1 })
          .pipe(Stream.take(2), Stream.runCollect);
        expect(followed.map(({ event }) => event.amount)).toEqual([60, 70]);
        const watched = yield* view.watch(key).pipe(Stream.take(1), Stream.runCollect);
        expect(watched).toEqual([Option.some({ deposits: 1, withdrawals: 3 })]);
      }),
    ),
  );
};

/** The kernel's platform with nothing stored, on one backend. */
type Backend<E> = Layer.Layer<Platform | SecureRandom.SecureRandom | Transaction.Transaction, E>;

/** What the kernel's platform adds: a command and all it leads to are one transaction. */
export const transactions = <E>(make: () => Backend<E>) => {
  const on = <A, E2>(body: Effect.Effect<A, E2, Members | Transaction.Transaction>) =>
    Effect.suspend(() =>
      body.pipe(
        Effect.provide(Layer.merge(BankLive, DirectoryLive).pipe(Layer.provideMerge(make()))),
      ),
    );

  it.live("has run every view and policy when a command returns", () =>
    on(
      Effect.gen(function* () {
        yield* deposit("a", 100);
        yield* withdraw("a", 50);
        expect(yield* balances("a", "fees")).toEqual([50, 1]);
        expect(yield* summary("a")).toEqual(Option.some({ deposits: 1, withdrawals: 1 }));
        expect(yield* alerts).toEqual(Option.some({ amounts: [50] }));
      }),
    ),
  );

  it.live("undoes a command whose policy breaks (TX-001)", () =>
    on(
      Effect.gen(function* () {
        yield* deposit("a", 100);
        const broke = yield* Effect.exit(withdraw("a", Bank.unlucky));
        expect(defectOf(broke)).toEqual(Option.some("the policy broke"));
        expect(yield* balances("a", "fees")).toEqual([100, 0]);
        expect(yield* summary("a")).toEqual(Option.some({ deposits: 1, withdrawals: 0 }));
      }),
    ),
  );

  it.live("commits several commands together, each reading the ones before (TX-004)", () =>
    on(
      Effect.gen(function* () {
        const seen = yield* Transaction.atomically(
          Effect.gen(function* () {
            yield* deposit("a", 100, { commandId: "first" });
            yield* withdraw("a", 60);
            yield* transfer("a", "b", 40);
            yield* deposit("a", 100, { commandId: "first" });

            return [yield* balances("a", "b", "fees"), yield* alerts, yield* summary("a")];
          }),
        );
        expect(seen).toEqual([
          [0, 40, 2],
          Option.some({ amounts: [60] }),
          Option.some({ deposits: 1, withdrawals: 2 }),
        ]);
        expect(yield* balances("a", "b", "fees")).toEqual([0, 40, 2]);
        expect((yield* deposit("a", 1)).version).toBe(4);
      }),
    ),
  );

  it.live("undoes every command when a later one is refused (TX-001)", () =>
    on(
      Effect.gen(function* () {
        yield* deposit("a", 10);
        const refused = yield* Transaction.atomically(
          Effect.andThen(deposit("b", 5), withdraw("a", 999)),
        ).pipe(Effect.flip);
        expect(refused._tag).toBe("Insufficient");
        expect(yield* balances("a", "b")).toEqual([10, 0]);
        expect(yield* summary("b")).toEqual(Option.none());
      }),
    ),
  );

  it.live("goes on after a nested transaction fails, without its writes (TX-001)", () =>
    on(
      Effect.gen(function* () {
        const seen = yield* Transaction.atomically(
          Effect.gen(function* () {
            yield* deposit("a", 10);
            yield* Transaction.atomically(
              Effect.andThen(deposit("a", 1000), Effect.fail("dropped")),
            ).pipe(Effect.ignore);
            yield* Effect.ignore(withdraw("a", 999));
            yield* deposit("a", 5);
            return yield* balances("a");
          }),
        );
        expect(seen).toEqual([15]);
        expect(yield* balances("a")).toEqual([15]);
        expect(yield* summary("a")).toEqual(Option.some({ deposits: 2, withdrawals: 0 }));
      }),
    ),
  );

  it.live("runs commands sent at once in one transaction, one at a time", () =>
    on(
      Effect.gen(function* () {
        yield* Transaction.atomically(
          Effect.forEach(Array.range(1, 5), (amount) => deposit("a", amount), {
            concurrency: "unbounded",
          }),
        );
        expect(yield* balances("a")).toEqual([15]);
      }),
    ),
  );

  it.live("applies concurrent commands to one instance one after the other (AGG-001)", () =>
    on(
      Effect.gen(function* () {
        yield* deposit("a", 100);
        yield* deposit("b", 100);
        yield* Effect.forEach(
          Array.range(1, 4),
          (index) =>
            DomainPlatform.surfaceFailures(
              index % 2 === 0 ? transfer("a", "b", 1) : transfer("b", "a", 1),
            ).pipe(Effect.retry({ times: 20, while: ({ _tag }) => _tag !== "Insufficient" })),
          { concurrency: "unbounded" },
        );
        expect(yield* balances("a", "b", "fees")).toEqual([100, 100, 4]);
      }),
    ),
  );

  it.live("holds an instance a decision only read until it commits (READ-002)", () =>
    on(
      Effect.gen(function* () {
        const draws = yield* Bank.Draws;
        yield* deposit("a", 50);
        yield* deposit("b", 50);
        // Each alone is covered by the two together; both would overdraw them.
        const exits = yield* Effect.forEach(
          [
            { from: "a", cover: "b" },
            { from: "b", cover: "a" },
          ],
          (pair) => Effect.exit(draws.send(new Bank.Draw({ ...pair, amount: 100 }))),
          { concurrency: "unbounded" },
        );
        expect(Array.filter(exits, Exit.isSuccess)).toHaveLength(1);
        const left = yield* balances("a", "b");
        expect(Array.reduce(left, 0, (sum, each) => sum + each)).toBe(0);
      }),
    ),
  );

  it.live("dies with the rule a command broke, and writes nothing (RULE-001)", () =>
    on(
      Effect.gen(function* () {
        const accounts = yield* Bank.Account;
        const transfers = yield* Bank.Transfers;
        yield* deposit("a", 10);
        yield* accounts.send(new Bank.Assign({ id: "a", owner: "u-1" }));
        yield* accounts.send(new Bank.Assign({ id: "a", owner: "u-1" }));

        const invariant = yield* Effect.exit(
          accounts.send(new Bank.Adjust({ id: "a", balance: -101 })),
        );
        expect(defectOf(invariant)).toEqual(
          Option.some(
            new RuleBroken({
              declaredBy: "Account",
              streams: ["Account/a"],
              kind: "invariant",
              rule: "NeverFarOverdrawn",
            }),
          ),
        );
        const transition = yield* Effect.exit(
          accounts.send(new Bank.Assign({ id: "a", owner: "u-2" })),
        );
        expect(defectOf(transition)).toEqual(
          Option.some(
            new RuleBroken({
              declaredBy: "Account",
              streams: ["Account/a"],
              kind: "transition",
              rule: "KeepsItsOwner",
            }),
          ),
        );
        const together = yield* Effect.exit(
          transfers.send(new Bank.Transfer({ from: "a", to: "b", amount: 5, skim: 1 })),
        );
        expect(defectOf(together)).toEqual(
          Option.some(
            new RuleBroken({
              declaredBy: "Transfer",
              streams: ["Account/a", "Account/b"],
              kind: "transition",
              rule: "MoneyIsConserved",
            }),
          ),
        );
        expect(yield* accounts.get("a")).toEqual({ balance: 10, owner: Option.some("u-1") });
        expect(yield* balances("b")).toEqual([0]);
      }),
    ),
  );

  it.live("refuses a command that breaks a declared constraint with its rejection (AGG-003)", () =>
    on(
      Effect.gen(function* () {
        const users = yield* Bank.User;
        yield* users.send(new Bank.Register({ id: "u-1", email: "one" }));
        const taken = yield* Effect.flip(
          users.send(new Bank.Register({ id: "u-2", email: "one" })),
        );
        expect(taken).toEqual(new Bank.EmailTaken({ email: "one" }));
        expect(yield* users.get("u-2")).toEqual({ email: "" });
        yield* users.send(new Bank.Register({ id: "u-2", email: "two" }));
        // The other command does not declare the rejection, so it is a defect.
        const undeclared = yield* Effect.exit(
          users.send(new Bank.ChangeEmail({ id: "u-2", email: "one" })),
        );
        expect(Option.exists(defectOf(undeclared), Schema.is(ConstraintViolated))).toBe(true);
        expect(yield* users.get("u-2")).toEqual({ email: "two" });
      }),
    ),
  );
};
