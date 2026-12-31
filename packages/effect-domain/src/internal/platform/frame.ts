/**
 * What the platform keeps for each open transaction: the deliveries still to
 * run inside it and, on a staged backend, copies of its own writes. A nested
 * transaction's are joined to the outer one's only when it succeeds (`TX-001`).
 */
import type { Delivery } from "@alchemy.run/domain/Platform";
import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as DomainStore from "../../DomainStore.ts";
import { VersionConflict } from "../../Errors.ts";
import { ReactionDepthExceeded } from "../../Policy.ts";
import type * as Repository from "../../Repository.ts";
import { InTransaction, Transaction } from "../../Transaction.ts";

/** A delivery to a view or a policy that runs before its transaction commits. */
interface Pending {
  readonly deliver: Effect.Effect<void>;
  /** How many deliveries in a row led to this one, itself included. */
  readonly depth: number;
}

/** What a staged transaction wrote (or first read) itself, as its later reads must see it. */
interface Copies {
  readonly heads: HashMap.HashMap<string, DomainStore.Head>;
  readonly entries: HashMap.HashMap<string, ReadonlyArray<DomainStore.Entry>>;
  readonly receipts: HashMap.HashMap<string, Schema.Json>;
  readonly states: HashMap.HashMap<string, Repository.Loaded<unknown>>;
}

const noCopies: Copies = {
  heads: HashMap.empty(),
  entries: HashMap.empty(),
  receipts: HashMap.empty(),
  states: HashMap.empty(),
};

interface Frame {
  readonly pending: Ref.Ref<ReadonlyArray<Pending>>;
  readonly copies: Ref.Ref<Copies>;
  /** Held by the nested transaction that is open: savepoints on one connection can't overlap. */
  readonly turn: Semaphore.Semaphore;
}

const CurrentFrame = Context.Reference<Option.Option<Frame>>("effect-domain/DomainPlatform/Frame", {
  defaultValue: Option.none,
});

/** How deep the delivery that is running is, or 0 outside one. */
const Depth = Context.Reference<number>("effect-domain/DomainPlatform/Depth", {
  defaultValue: () => 0,
});

const makeFrame = (copies: Copies): Effect.Effect<Frame> =>
  Effect.all(
    {
      pending: Ref.make<ReadonlyArray<Pending>>([]),
      copies: Ref.make(copies),
      turn: Semaphore.make(1),
    },
    { concurrency: 1 },
  );

const frame: Effect.Effect<Frame> = Effect.flatMap(
  Effect.service(CurrentFrame),
  Option.match({
    onNone: () =>
      Effect.die("a hosted model was used in a transaction that DomainPlatform did not open"),
    onSome: Effect.succeed,
  }),
);

/** The transaction `inner` runs, with a frame of its own at each level of nesting. */
export const framed = (inner: Transaction["Service"]): Transaction["Service"] => {
  const nested = <A, E, R>(parent: Frame, work: Effect.Effect<A, E, R>) =>
    Semaphore.withPermit(
      parent.turn,
      Effect.flatMap(Effect.flatMap(Ref.get(parent.copies), makeFrame), (own) =>
        inner.atomically(Effect.provideService(work, CurrentFrame, Option.some(own))).pipe(
          Effect.tap(() =>
            Effect.gen(function* () {
              yield* Ref.set(parent.copies, yield* Ref.get(own.copies));
              const pending = yield* Ref.get(own.pending);
              yield* Ref.update(parent.pending, Array.appendAll(pending));
            }),
          ),
        ),
      ),
    );
  // Made inside the work: a staged transaction that runs again starts afresh.
  const root = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    inner.atomically(
      Effect.flatMap(makeFrame(noCopies), (own) =>
        Effect.provideService(work, CurrentFrame, Option.some(own)),
      ),
    );
  return Transaction.of({
    ...inner,
    atomically: (work) =>
      Effect.flatMap(Effect.service(CurrentFrame), (open) =>
        Option.match(open, {
          onSome: (parent) => nested(parent, work),
          onNone: () =>
            inner.staged === true
              ? Effect.flatMap(Effect.serviceOption(InTransaction), (outer) =>
                  Option.isNone(outer)
                    ? root(work)
                    : Effect.die(
                        "a staged transaction that uses a hosted model must be opened with DomainPlatform's Transaction",
                      ),
                )
              : root(work),
        }),
      ),
  });
};

/** Queue `deliveries` behind those already waiting in the open transaction. */
export const enqueue = (
  deliveries: ReadonlyArray<Delivery>,
  deliver: (delivery: Delivery) => Effect.Effect<void>,
  maxDepth: number,
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const depth = (yield* Depth) + 1;
    const first = Array.head(deliveries);
    if (Option.isSome(first) && depth > maxDepth) {
      return yield* Effect.die(
        new ReactionDepthExceeded({ maxDepth, aggregate: first.value.origin }),
      );
    }
    const { pending } = yield* frame;
    return yield* Ref.update(
      pending,
      Array.appendAll(Array.map(deliveries, (delivery) => ({ deliver: deliver(delivery), depth }))),
    );
  });

const next = Effect.flatMap(frame, ({ pending }) =>
  Ref.modify(pending, (all): readonly [Option.Option<Pending>, ReadonlyArray<Pending>] => [
    Array.head(all),
    Array.drop(all, 1),
  ]),
);

const deliverAll: Effect.Effect<void> = Effect.suspend(() =>
  Effect.flatMap(
    next,
    Option.match({
      onNone: () => Effect.void,
      onSome: ({ deliver, depth }) =>
        Effect.andThen(Effect.provideService(deliver, Depth, depth), deliverAll),
    }),
  ),
);

/**
 * Run what the open transaction has queued, and what that queues, first in
 * first out: a view key drops a delivery that arrives after a later one of its
 * source. Inside a delivery there is nothing to do, as its own drain goes on.
 */
export const drain: Effect.Effect<void> = Effect.flatMap(Effect.service(Depth), (depth) =>
  depth === 0 ? deliverAll : Effect.void,
);

const updateCopies = (change: (copies: Copies) => Copies) =>
  Effect.flatMap(frame, ({ copies }) => Ref.update(copies, change));

const copied = <A>(of: (copies: Copies) => HashMap.HashMap<string, A>, key: string) =>
  Effect.flatMap(frame, ({ copies }) =>
    Effect.map(Ref.get(copies), (own) => HashMap.get(of(own), key)),
  );

const keyOf = (...parts: ReadonlyArray<string>) =>
  Array.join(Array.map(parts, encodeURIComponent), "/");
const streamKey = ({ model, source, key }: DomainStore.Address) => keyOf(model, source, key);

/** `store` as a staged transaction must see it: its own writes over committed state (`TX-004`). */
export const withCopies = (
  store: DomainStore.DomainStore["Service"],
): DomainStore.DomainStore["Service"] => {
  const head = (address: DomainStore.Address) => {
    const key = streamKey(address);
    return Effect.flatMap(
      copied(({ heads }) => heads, key),
      Option.match({
        onSome: Effect.succeed,
        onNone: () =>
          // Kept, so that what is saved or confirmed is what was read first.
          Effect.tap(store.open(address), (read) =>
            updateCopies((own) => ({ ...own, heads: HashMap.set(own.heads, key, read) })),
          ),
      }),
    );
  };
  const ownEntries = (address: DomainStore.Address) =>
    Effect.map(
      copied(({ entries }) => entries, streamKey(address)),
      Option.getOrElse(() => Array.empty<DomainStore.Entry>()),
    );
  return DomainStore.DomainStore.of({
    ...store,
    open: head,
    head,
    save: (write) =>
      Effect.tap(store.save(write), (revision) => {
        const key = streamKey(write.address);
        const { version, snapshot } = write;
        return Effect.flatMap(ownEntries(write.address), (before) =>
          updateCopies((own) => ({
            ...own,
            heads: HashMap.set(own.heads, key, { revision, version, snapshot }),
            entries: HashMap.set(own.entries, key, [...before, ...write.entries]),
          })),
        );
      }),
    entries: (address, range) =>
      Effect.zipWith(store.entries(address, range), ownEntries(address), (committed, own) =>
        DomainStore.inRange(
          [...(range.order === "desc" ? Array.reverse(committed) : committed), ...own],
          range,
        ),
      ),
    receipt: (address, commandId) =>
      Effect.flatMap(
        copied(({ receipts }) => receipts, keyOf(streamKey(address), commandId)),
        Option.match({
          onSome: Effect.succeedSome,
          onNone: () => store.receipt(address, commandId),
        }),
      ),
    recordReceipt: (address, commandId, result) => {
      const key = keyOf(streamKey(address), commandId);
      return Effect.flatMap(
        copied(({ receipts }) => receipts, key),
        (held) =>
          Option.isSome(held)
            ? Effect.fail(new VersionConflict({ aggregate: address.source, id: address.key }))
            : Effect.andThen(
                store.recordReceipt(address, commandId, result),
                updateCopies((own) => ({
                  ...own,
                  receipts: HashMap.set(own.receipts, key, result),
                })),
              ),
      );
    },
  });
};

/** `repository` as a staged transaction must see it, by the aggregate's `name` (`TX-004`). */
export const repositoryWithCopies = <State>(
  name: string,
  repository: Repository.Repository<string, State>,
): Repository.Repository<string, State> => {
  const keep = (id: string, loaded: Repository.Loaded<State>) =>
    updateCopies((own) => ({
      ...own,
      states: HashMap.set(own.states, keyOf(name, id), loaded),
    }));
  return {
    load: (id) =>
      Effect.flatMap(
        copied(({ states }) => states, keyOf(name, id)),
        Option.match({
          // SAFETY: only this repository writes the aggregate's copies, so each holds its state.
          onSome: (own) => Effect.succeedSome(own as Repository.Loaded<State>),
          onNone: () =>
            Effect.tap(
              repository.load(id),
              Option.match({ onNone: () => Effect.void, onSome: (loaded) => keep(id, loaded) }),
            ),
        }),
      ),
    save: (write) =>
      Effect.tap(repository.save(write), (version) =>
        keep(write.id, { state: write.state, version }),
      ),
  };
};
