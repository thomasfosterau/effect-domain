import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import { change } from "./fixtures/change.ts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  AddMember,
  AlreadyMember,
  CreateList,
  EnsureMember,
  ListId,
  MemberAdded,
  OwnerTaken,
  ownerKey,
  SharedList,
} from "./fixtures/SharedList.ts";

const l1 = ListId.make("l-1");
const l2 = ListId.make("l-2");

const withList = (given: ReadonlyArray<readonly [ListId, typeof SharedList.state.Type]> = []) =>
  Testing.repository(SharedList, { given }).pipe(Layer.provideMerge(Testing.layer));

const withUniqueOwner = (unique: Record<string, ReadonlyArray<"owner" | "members">>) =>
  Testing.repository(SharedList, {
    given: [[l1, { owner: "u-1", members: ["u-1"] }]],
    unique,
  }).pipe(Layer.provideMerge(Testing.layer));

const seeded = withList([[l1, { owner: "u-1", members: ["u-1"] }]]);

const load = (id: ListId) =>
  Transaction.atomically(
    Effect.gen(function* () {
      const repository = yield* SharedList.Repository;
      return yield* repository.load(id);
    }),
  );

describe("execute", () => {
  it.effect("creates an instance at version 0 and records its events", () =>
    Effect.gen(function* () {
      const executed = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new CreateList({ owner: "u-1" })),
      );
      expect(executed.version).toBe(0n);
      expect(executed.state).toEqual({ owner: "u-1", members: ["u-1"] });
      expect(yield* Testing.recorded).toEqual([
        {
          aggregate: "SharedList",
          id: "l-1",
          version: 0n,
          events: [
            { _tag: "ListCreated", payload: { _tag: "ListCreated", listId: "l-1", owner: "u-1" } },
          ],
        },
      ]);
    }).pipe(Effect.provide(withList())),
  );

  it.effect("appends the next version on an update", () =>
    Effect.gen(function* () {
      const executed = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" })),
      );
      expect(executed.version).toBe(1n);
      expect(executed.events).toEqual([new MemberAdded({ listId: l1, userId: "u-2" })]);
      const stored = yield* load(l1);
      expect(Option.map(stored, (loaded) => loaded.state.members)).toEqual(
        Option.some(["u-1", "u-2"]),
      );
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("fails with the handler's rejection and writes nothing", () =>
    Effect.gen(function* () {
      const error = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-1" })),
      ).pipe(Effect.flip);
      expect(error).toEqual(new AlreadyMember({ userId: "u-1" }));
      expect(Option.map(yield* load(l1), (loaded) => loaded.version)).toEqual(Option.some(0n));
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("writes no version and records nothing when the decision is unchanged", () =>
    Effect.gen(function* () {
      const executed = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new EnsureMember({ userId: "u-1" })),
      );
      expect(executed.version).toBe(0n);
      expect(executed.events).toEqual([]);
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("saves a change with no events without touching the outbox", () =>
    Effect.gen(function* () {
      const executed = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new EnsureMember({ userId: "u-2" })),
      );
      expect(executed.version).toBe(1n);
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("fails AggregateNotFound for an update on a missing instance", () =>
    Effect.gen(function* () {
      const error = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l2, new AddMember({ userId: "u-2" })),
      ).pipe(Effect.flip);
      expect(error._tag).toBe("AggregateNotFound");
      expect(error).toMatchObject({ aggregate: "SharedList", id: "l-2" });
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("fails AggregateAlreadyExists for a create on a taken id", () =>
    Effect.gen(function* () {
      const error = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new CreateList({ owner: "u-9" })),
      ).pipe(Effect.flip);
      expect(error._tag).toBe("AggregateAlreadyExists");
    }).pipe(Effect.provide(seeded)),
  );
});

class Deposited extends Schema.TaggedClass<Deposited, { readonly brand: unique symbol }>()(
  "Deposited",
  { amount: Schema.BigInt, at: Schema.DateTimeUtc },
) {}
class Deposit extends Schema.TaggedClass<Deposit, { readonly brand: unique symbol }>()("Deposit", {
  amount: Schema.BigInt,
}) {}

const Account = Aggregate.make("Account", {
  id: Schema.String,
  state: Schema.Struct({ balance: Schema.BigInt }),
  events: [Deposited],
}).creates(Deposit, ({ amount }) =>
  Effect.succeed(
    Decision.accept({ balance: amount }, [
      new Deposited({ amount, at: DateTime.makeUnsafe("2026-01-02T03:04:05.000Z") }),
    ]),
  ),
);

describe("execute's outbox payloads", () => {
  it.effect("records each event's JSON encoding, whatever its fields' encoded types", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Aggregate.execute(Account, "a-1", new Deposit({ amount: 9007199254740993n })),
      );
      const [entry] = yield* Testing.recorded;
      expect(entry?.events).toEqual([
        {
          _tag: "Deposited",
          payload: {
            _tag: "Deposited",
            amount: "9007199254740993",
            at: "2026-01-02T03:04:05.000Z",
          },
        },
      ]);
    }).pipe(Effect.provide(Testing.repository(Account).pipe(Layer.provideMerge(Testing.layer)))),
  );
});

describe("execute with a constraint", () => {
  it.effect("fails with the declared rejection and writes nothing", () =>
    Effect.gen(function* () {
      const error = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-1" })),
      ).pipe(Effect.flip);
      expect(error).toEqual(new OwnerTaken({ owner: "u-1" }));
      expect(yield* load(l2)).toEqual(Option.none());
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(withUniqueOwner({ [ownerKey]: ["owner"] }))),
  );

  it.effect("saves when no other instance holds the value", () =>
    Effect.gen(function* () {
      const created = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-2" })),
      );
      const updated = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" })),
      );
      expect([created.version, updated.version]).toEqual([0n, 1n]);
    }).pipe(Effect.provide(withUniqueOwner({ [ownerKey]: ["owner"] }))),
  );

  it.effect("dies on a constraint the aggregate does not declare", () =>
    Effect.gen(function* () {
      const exit = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-1" })),
      ).pipe(Effect.exit);
      expect(Exit.hasDies(exit)).toBe(true);
      expect(yield* load(l2)).toEqual(Option.none());
    }).pipe(Effect.provide(withUniqueOwner({ shared_list_other_key: ["owner"] }))),
  );
});

describe("Transaction.atomically", () => {
  it.effect("rolls back every command of a batch when one is rejected", () =>
    Effect.gen(function* () {
      const error = yield* Transaction.atomically(
        Effect.gen(function* () {
          yield* Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-2" }));
          yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-3" }));
          yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-1" }));
        }),
      ).pipe(Effect.flip);
      expect(error._tag).toBe("AlreadyMember");
      expect(yield* load(l2)).toEqual(Option.none());
      expect(Option.map(yield* load(l1), (loaded) => loaded.state.members)).toEqual(
        Option.some(["u-1"]),
      );
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("rolls back a nested transaction alone, so the outer work can recover", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Effect.gen(function* () {
          yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" }));
          yield* Transaction.atomically(
            Effect.gen(function* () {
              yield* Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-2" }));
              yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" }));
            }),
          ).pipe(Effect.ignore);
        }),
      );
      expect(yield* load(l2)).toEqual(Option.none());
      expect(Option.map(yield* load(l1), (loaded) => loaded.version)).toEqual(Option.some(1n));
      expect((yield* Testing.recorded).map((entry) => entry.id)).toEqual(["l-1"]);
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("rolls back on a defect", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Effect.gen(function* () {
          yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" }));
          return yield* Effect.die("boom");
        }),
      ).pipe(Effect.exit);
      expect(Option.map(yield* load(l1), (loaded) => loaded.version)).toEqual(Option.some(0n));
    }).pipe(Effect.provide(seeded)),
  );
});

describe("Testing.repository", () => {
  it.effect("fails VersionConflict when the stored version moved", () =>
    Effect.gen(function* () {
      const repository = yield* SharedList.Repository;
      const state = { owner: "u-1", members: ["u-1"] };
      const save = (expected: Option.Option<bigint>) =>
        Transaction.atomically(repository.save({ id: l1, expected, state, change }));
      expect(yield* save(Option.some(0n))).toBe(1n);
      expect((yield* save(Option.some(0n)).pipe(Effect.flip))._tag).toBe("VersionConflict");
      expect((yield* save(Option.none()).pipe(Effect.flip))._tag).toBe("VersionConflict");
      expect((yield* save(Option.some(7n)).pipe(Effect.flip))._tag).toBe("VersionConflict");
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("serialises concurrent transactions, so the second decides on the first's result", () =>
    Effect.gen(function* () {
      const add = (userId: string) =>
        Transaction.atomically(Aggregate.execute(SharedList, l1, new AddMember({ userId })));
      const [firstExecuted, secondExecuted] = yield* Effect.all([add("u-2"), add("u-3")], {
        concurrency: "unbounded",
      });
      expect(
        [firstExecuted.version, secondExecuted.version].toSorted((length, index) =>
          Number(length - index),
        ),
      ).toEqual([1n, 2n]);
      expect(Option.map(yield* load(l1), (loaded) => loaded.state.members.length)).toEqual(
        Option.some(3),
      );
    }).pipe(Effect.provide(seeded)),
  );

  it.effect("fails ConstraintViolated when another instance holds a unique value", () =>
    Effect.gen(function* () {
      const repository = yield* SharedList.Repository;
      const error = yield* Transaction.atomically(
        repository.save({
          id: l2,
          expected: Option.none(),
          state: { owner: "u-1", members: [] },
          change,
        }),
      ).pipe(Effect.flip);
      expect(error).toMatchObject({
        _tag: "ConstraintViolated",
        aggregate: "SharedList",
        id: "l-2",
        constraint: ownerKey,
        detail: Option.some("Key (owner) already exists."),
      });
    }).pipe(Effect.provide(withUniqueOwner({ [ownerKey]: ["owner"] }))),
  );
});
