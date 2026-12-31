import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as BigInt from "effect/BigInt";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import { Aggregate, Transaction } from "@thomasfosterau/effect-domain";
import { TransientFailure, VersionConflict } from "@thomasfosterau/effect-domain/Errors";
import * as Testing from "@thomasfosterau/effect-domain/Testing";
import {
  AddMember,
  CreateList,
  EnsureMember,
  ListId,
  type ListState,
  ownerKey,
  SharedList,
} from "./fixtures/SharedList.ts";

const l1 = ListId.make("l-1");
const l2 = ListId.make("l-2");

const staged = (
  given: ReadonlyArray<readonly [ListId, ListState]> = [[l1, { owner: "u-1", members: ["u-1"] }]],
  options: { readonly attempts?: number } = {},
) =>
  Testing.repository(SharedList, { given, unique: { [ownerKey]: ["owner"] } }).pipe(
    Layer.provideMerge(Testing.layerStaged(options)),
  );

const load = (id: ListId) =>
  Transaction.atomically(SharedList.Repository.use((repository) => repository.load(id)));

/**
 * A barrier for two transactions: each `arrive`s after deciding, and waits
 * for the other, so both decide against the same version before either
 * commits.
 */
const bothLoaded = Effect.fn("bothLoaded")(function* () {
  const arrived = yield* Ref.make(0);
  const both = yield* Deferred.make<void>();

  return {
    arrive: Effect.flatMap(
      Ref.updateAndGet(arrived, (count) => count + 1),
      (count) => (count >= 2 ? Deferred.succeed(both, undefined) : Deferred.await(both)),
    ),
  };
});

describe("Transaction.staged", () => {
  it.effect("commits every write of the transaction as one batch", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Effect.all(
          [
            Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" })),
            Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-3" })),
          ],
          { concurrency: 1 },
        ),
      );
      expect(yield* load(l1)).toMatchObject({ _tag: "Some", value: { version: 1n } });
      expect(yield* load(l2)).toMatchObject({ _tag: "Some", value: { version: 0n } });
      expect((yield* Testing.recorded).map(({ id }) => id)).toEqual(["l-1", "l-2"]);
    }).pipe(Effect.provide(staged())),
  );

  it.effect("writes nothing until the work succeeds, and nothing when it fails", () =>
    Effect.gen(function* () {
      const seen = yield* Transaction.atomically(
        Effect.gen(function* () {
          yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" }));
          // No read-your-writes: the transaction still sees the committed state.
          return yield* SharedList.Repository.use((repository) => repository.load(l1));
        }),
      );
      expect(seen).toMatchObject({ _tag: "Some", value: { version: 0n } });
      const failed = yield* Transaction.atomically(
        Effect.andThen(
          Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-3" })),
          Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-1" })),
        ),
      ).pipe(Effect.flip);
      expect(failed._tag).toBe("AlreadyMember");
      expect(yield* load(l1)).toMatchObject({
        _tag: "Some",
        value: { version: 1n, state: { members: ["u-1", "u-2"] } },
      });
      expect(yield* Testing.recorded).toHaveLength(1);
    }).pipe(Effect.provide(staged())),
  );

  it.effect("keeps a nested transaction's writes only when it succeeds", () =>
    Effect.gen(function* () {
      yield* Transaction.atomically(
        Effect.gen(function* () {
          yield* Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-3" }));
          const inner = yield* Transaction.atomically(
            Effect.andThen(
              Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" })),
              Effect.fail("abandon"),
            ),
          ).pipe(Effect.flip);
          expect(inner).toBe("abandon");
        }),
      );
      expect(yield* load(l1)).toMatchObject({ _tag: "Some", value: { version: 0n } });
      expect(yield* load(l2)).toMatchObject({ _tag: "Some", value: { version: 0n } });
    }).pipe(Effect.provide(staged())),
  );

  it.effect("retries from the load when another commit moved the version", () =>
    Effect.gen(function* () {
      const barrier = yield* bothLoaded();
      const runs = yield* Ref.make(0);
      const add = (userId: string) =>
        Transaction.atomically(
          Effect.gen(function* () {
            yield* Ref.update(runs, (count) => count + 1);
            const executed = yield* Aggregate.execute(SharedList, l1, new AddMember({ userId }));
            yield* barrier.arrive;

            return executed.version;
          }),
        );
      const versions = yield* Effect.all([add("u-2"), add("u-3")], { concurrency: 2 });
      expect(Array.sort(versions, BigInt.Order)).toEqual([1n, 2n]);
      expect(yield* Ref.get(runs)).toBe(3);
      expect(yield* load(l1)).toMatchObject({
        _tag: "Some",
        value: { version: 2n },
      });
      expect(yield* Testing.recorded).toHaveLength(2);
    }).pipe(Effect.provide(staged())),
  );

  it.effect("fails TransientFailure when the conflict outlasts the attempts", () =>
    Effect.gen(function* () {
      const barrier = yield* bothLoaded();
      const ensure = (userId: string) =>
        Transaction.atomically(
          Effect.andThen(
            Aggregate.execute(SharedList, l1, new EnsureMember({ userId })),
            barrier.arrive,
          ),
        );
      const exits = yield* Effect.all([Effect.exit(ensure("u-2")), Effect.exit(ensure("u-3"))], {
        concurrency: 2,
      });
      expect(exits.filter(Exit.isFailure).map(Exit.findErrorOption)).toEqual([
        Option.some(
          new TransientFailure({
            message: "SharedList l-1 kept changing while this transaction committed",
            cause: new VersionConflict({ aggregate: "SharedList", id: "l-1" }),
          }),
        ),
      ]);
      expect(yield* load(l1)).toMatchObject({ _tag: "Some", value: { version: 1n } });
    }).pipe(Effect.provide(staged(undefined, { attempts: 1 }))),
  );

  it.effect("reports a constraint the repository checks from save, typed", () =>
    Effect.gen(function* () {
      const taken = yield* Transaction.atomically(
        Aggregate.execute(SharedList, l2, new CreateList({ owner: "u-1" })),
      ).pipe(Effect.flip);
      expect(taken._tag).toBe("OwnerTaken");
      expect(yield* load(l2)).toMatchObject({ _tag: "None" });
    }).pipe(Effect.provide(staged())),
  );

  it.effect("finds a constraint a concurrent commit broke on the retry", () =>
    Effect.gen(function* () {
      const barrier = yield* bothLoaded();
      const create = (id: ListId) =>
        Transaction.atomically(
          Effect.andThen(
            Aggregate.execute(SharedList, id, new CreateList({ owner: "u-9" })),
            barrier.arrive,
          ),
        );
      const exits = yield* Effect.all(
        [Effect.exit(create(ListId.make("l-8"))), Effect.exit(create(ListId.make("l-9")))],
        { concurrency: 2 },
      );
      const errors = exits.filter(Exit.isFailure).map(Exit.findErrorOption);
      expect(errors).toMatchObject([{ _tag: "Some", value: { _tag: "OwnerTaken" } }]);
    }).pipe(Effect.provide(staged([]))),
  );

  it.effect("drops the staged writes of interrupted work", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const fiber = yield* Effect.forkChild(
        Transaction.atomically(
          Effect.gen(function* () {
            yield* Aggregate.execute(SharedList, l1, new AddMember({ userId: "u-2" }));
            yield* Deferred.succeed(started, undefined);
            return yield* Effect.never;
          }),
        ),
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      expect(yield* load(l1)).toMatchObject({ _tag: "Some", value: { version: 0n } });
      expect(yield* Testing.recorded).toEqual([]);
    }).pipe(Effect.provide(staged())),
  );
});

describe("Transaction.stage", () => {
  it.effect("dies outside a staged transaction", () => {
    const journal = Transaction.makeJournal<string>("tests/journal");
    return Effect.gen(function* () {
      const exit = yield* Effect.exit(Transaction.atomically(Transaction.stage(journal, "write")));
      expect(Exit.hasDies(exit)).toBe(true);
    }).pipe(Effect.provide(Testing.layer));
  });
});
