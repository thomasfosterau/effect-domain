/**
 * An in-memory backend for every port, for stories and for adapters' parity
 * suites, in either `Transaction` mode. It honours the contract: one writer
 * at a time, and a failed transaction (or nested savepoint) restores what it
 * changed.
 *
 * @since 0.1.0
 */
import * as Query from "@thomasfosterau/effect-ext/Query";
import * as Context from "effect/Context";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { type Aggregate, scopeLoaded, type Tagged } from "./Aggregate.ts";
import * as DomainStore from "./DomainStore.ts";
import { ConstraintViolated, StoredStateInvalid, VersionConflict } from "./Errors.ts";
import * as FieldRole from "./FieldRole.ts";
import * as History from "./History.ts";
import * as Locale from "./Locale.ts";
import * as Ontology from "./Ontology.ts";
import * as Read from "./Read.ts";
import { Outbox, type Entry } from "./Outbox.ts";
import * as Repository from "./Repository.ts";
import * as Relationship from "./Relationship.ts";
import * as Trait from "./Trait.ts";
import * as Type from "./Type.ts";
import * as Transaction_ from "./Transaction.ts";
import { InTransaction, Transaction } from "./Transaction.ts";

/** Something a transaction must restore on failure: taking a snapshot yields its restore. */
type Participant = Effect.Effect<Effect.Effect<void>>;

const snapshotOf = <A>(ref: Ref.Ref<A>): Participant =>
  Effect.map(Ref.get(ref), (saved) => Ref.set(ref, saved));

/** The instance type of what a repository stores under an encoded id, if it stores an instance. */
type Lookup = (key: string) => Effect.Effect<Option.Option<string>>;

/** An instance as {@link repository} holds it: encoded as JSON, as a database would. */
interface StoredRow {
  readonly encoded: Schema.Json;
  readonly version: Repository.Version;
  /** Every version, oldest first, the current one last. */
  readonly versions: ReadonlyArray<StoredVersion>;
}

interface StoredVersion extends History.Entry {
  readonly encoded: Schema.Json;
}

/** The change a seeded instance's version `0n` carries. */
const seeding: History.Change = {
  action: "create",
  at: DateTime.makeUnsafe(0),
  actor: Option.none(),
  details: History.noDetails,
};

/** A write to the in-memory backend: it checks its guard against the current rows, then applies. */
type MemoryWrite = Effect.Effect<void, VersionConflict | ConstraintViolated>;

/**
 * The shared state behind {@link layer} and {@link layerStaged}: the outbox
 * entries recorded so far, the participants a transaction snapshots, every
 * repository's rows, so a save can check the targets of its relationships,
 * and how a write reaches the rows.
 *
 * @category services
 * @since 0.1.0
 */
export class MemoryBackend extends Context.Service<
  MemoryBackend,
  {
    readonly outbox: Ref.Ref<ReadonlyArray<Entry>>;
    readonly register: (participant: Participant) => Effect.Effect<void>;
    readonly registerLookup: (lookup: Lookup) => Effect.Effect<void>;
    /** The instance types of the instances, across every repository, held under `key`. */
    readonly lookup: (key: string) => Effect.Effect<ReadonlyArray<string>>;
    /** Registers a repository's committed instances, for {@link reads}. */
    readonly registerScan: (scan: Effect.Effect<ReadonlyArray<Read.Stored>>) => Effect.Effect<void>;
    /** Every repository's committed instances, as a read sees them. */
    readonly instances: Effect.Effect<ReadonlyArray<Read.Stored>>;
    /** Apply `write` now (interactive) or stage it for the commit (staged). */
    readonly write: (
      write: MemoryWrite,
    ) => Effect.Effect<void, VersionConflict | ConstraintViolated, InTransaction>;
  }
>()("effect-domain/Testing/MemoryBackend") {}

const journal = Transaction_.makeJournal<MemoryWrite>("effect-domain/Testing/Journal");

const makeLayer = (staged: Option.Option<{ readonly attempts?: number }>) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const outbox = yield* Ref.make<ReadonlyArray<Entry>>([]);
      const participants = yield* Ref.make<ReadonlyArray<Participant>>([snapshotOf(outbox)]);
      const writer = yield* Semaphore.make(1);
      const lookups = yield* Ref.make<ReadonlyArray<Lookup>>([]);
      const scans = yield* Ref.make<ReadonlyArray<Effect.Effect<ReadonlyArray<Read.Stored>>>>([]);

      /** Run `effect`, restoring every participant if it fails, dies or is interrupted. */
      const restoringOnError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.flatMap(
          Effect.flatMap(Ref.get(participants), (all) => Effect.all(all, { concurrency: 1 })),
          (restores) =>
            Effect.onError(effect, () => Effect.all(restores, { concurrency: 1, discard: true })),
        );

      const run = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        restoringOnError(work.pipe(Effect.provideService(InTransaction, { backend: "memory" })));

      const interactive = Transaction.of({
        atomically: (work) =>
          Effect.flatMap(Effect.serviceOption(InTransaction), (open) =>
            Option.isSome(open) ? run(work) : Semaphore.withPermit(writer, run(work)),
          ),
      });

      const transaction = Option.match(staged, {
        onNone: () => interactive,
        onSome: ({ attempts }) =>
          Transaction_.staged({
            backend: "memory",
            journal,
            ...(attempts !== undefined && { attempts }),
            commit: (writes) =>
              Semaphore.withPermit(
                writer,
                restoringOnError(Effect.all(writes, { concurrency: 1, discard: true })),
              ),
          }),
      });

      const write = (apply: MemoryWrite) =>
        Option.isSome(staged) ? Transaction_.stage(journal, apply) : apply;

      return Context.make(
        MemoryBackend,
        MemoryBackend.of({
          outbox,
          register: (participant) => Ref.update(participants, (all) => [...all, participant]),
          registerLookup: (lookup) => Ref.update(lookups, (all) => [...all, lookup]),
          registerScan: (scan) => Ref.update(scans, (all) => [...all, scan]),
          instances: Effect.map(
            Effect.flatMap(Ref.get(scans), (all) => Effect.all(all, { concurrency: 1 })),
            Array.flatten,
          ),
          lookup: (key) =>
            Effect.flatMap(Ref.get(lookups), (all) =>
              Effect.map(
                Effect.forEach(all, (lookup) => lookup(key), { concurrency: 1 }),
                Array.getSomes,
              ),
            ),
          write,
        }),
      ).pipe(
        Context.add(Transaction, transaction),
        Context.add(
          Outbox,
          Outbox.of({
            record: (entry) =>
              // An outbox write has no guard, so applying or staging it cannot fail.
              Effect.orDie(write(Ref.update(outbox, (entries) => [...entries, entry]))),
          }),
        ),
      );
    }),
  );

/**
 * `Transaction`, `Outbox` and the {@link MemoryBackend} that repositories
 * built by {@link repository} register with. Writes apply as they happen,
 * inside one writer's transaction, as on a database with interactive
 * transactions.
 *
 * @category layers
 * @since 0.1.0
 */
export const layer: Layer.Layer<Transaction | Outbox | MemoryBackend> = makeLayer(Option.none());

/**
 * The same backend in the staged-batch mode of `Transaction.staged`, as a
 * database without interactive transactions (Cloudflare D1) runs: work runs
 * concurrently against committed state, saves and outbox records are staged,
 * and each transaction commits its batch under one writer, checking every
 * version guard and constraint in order. A conflicting commit writes nothing
 * and re-runs the work, up to `attempts` times.
 *
 * @example
 * ```ts
 * import { Aggregate, Decision, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * class Count extends Schema.TaggedClass<Count>()("Count", {}) {}
 * const Counter = Aggregate.make("Counter", { id: Schema.String, state: Schema.Finite, events: [] })
 *   .handles(Count, (n) => Effect.succeed(Decision.accept(n + 1)))
 *
 * const program = Transaction.atomically(Aggregate.send(Counter, "c-1", new Count()))
 * const backend = Testing.repository(Counter, { given: [["c-1", 0]] }).pipe(
 *   Layer.provideMerge(Testing.layerStaged()),
 * )
 * strictEqual(Effect.runSync(program.pipe(Effect.provide(backend))).version, 1n)
 * ```
 *
 * @category layers
 * @since 0.1.0
 */
export const layerStaged = (
  options: { readonly attempts?: number } = {},
): Layer.Layer<Transaction | Outbox | MemoryBackend> => makeLayer(Option.some(options));

/**
 * How {@link repository} seeds and constrains its instances.
 *
 * @category models
 * @since 0.1.0
 */
export interface RepositoryOptions<Id, State> {
  /** Instances already present, each at version `0n`. */
  readonly given?: Iterable<readonly [Id, State]>;
  /**
   * Instances already present in their stored form, as JSON values, each at
   * version `0n`: an older shape the aggregate's `stored` schema upgrades, or
   * one it no longer decodes, which `load` fails `StoredStateInvalid` for.
   */
  readonly givenStored?: Iterable<readonly [Id, Schema.Json]>;
  /**
   * Unique constraints to simulate, by constraint name: the state fields each
   * covers. A save whose values for those fields equal another instance's
   * fails `ConstraintViolated`, as a database's unique index would.
   */
  readonly unique?: Record.ReadonlyRecord<string, ReadonlyArray<keyof State>>;
  /**
   * The ontology the stored instances belong to. A save then checks every
   * relationship of the instance, as a database's foreign keys would: each
   * target must be held by some repository of the same {@link layer} with
   * an instance type in the relationship's range, or the save fails
   * `ConstraintViolated` naming the relationship's constraint (`REL-001`).
   */
  readonly ontology?: Pick<Ontology.Ontology<Type.Any>, "get" | "targets">;
}

/**
 * An in-memory repository for `aggregate`, keyed by the encoded id, and its
 * `History` over every version saved. A seeded instance's version `0n` is a
 * `create` at the epoch. It
 * honours the `Repository` contract: `VersionConflict` for a moved version,
 * `ConstraintViolated` for a simulated unique constraint, and
 * `CrossTenantAccess` for a load outside the instance's tenant. Like a
 * database, it holds each instance encoded as JSON with the aggregate's
 * `state` and decodes it with its `stored` schema on load, failing
 * `StoredStateInvalid` when it doesn't decode; a state that doesn't encode
 * to JSON is a defect on save.
 *
 * @example
 * ```ts
 * import { Aggregate, Transaction } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { strictEqual } from "node:assert"
 *
 * const List = Aggregate.make("List", {
 *   id: Schema.String,
 *   state: Schema.Struct({ title: Schema.String, owner: Schema.String }),
 *   events: [],
 * })
 *
 * // Stored before `owner` was required, with no upgrade declared.
 * const backend = Testing.repository(List, { givenStored: [["l-1", { title: "Groceries" }]] }).pipe(
 *   Layer.provideMerge(Testing.layer),
 * )
 *
 * const failure = Effect.runSync(
 *   Transaction.atomically(List.Repository.use((repository) => repository.load("l-1"))).pipe(
 *     Effect.flip,
 *     Effect.provide(backend),
 *   ),
 * )
 * strictEqual(failure._tag, "StoredStateInvalid")
 * ```
 *
 * @category layers
 * @since 0.1.0
 */
export const repository = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  options: RepositoryOptions<Id, State> = {},
): Layer.Layer<Repository.For<Name> | History.For<Name>, never, MemoryBackend> => {
  const encode = Schema.encodeSync(aggregate.id);
  const encodeState = (state: State) =>
    Effect.orDie(Schema.encodeEffect(Schema.toCodecJson(aggregate.state))(state));
  const storedJson = Schema.toCodecJson(aggregate.stored);
  const decodeStored = Schema.decodeUnknownEffect(storedJson);
  const decodeStoredOption = Schema.decodeUnknownOption(storedJson);
  /** The decoded instance of a row, when it still decodes: what scans and constraints see. */
  const stateOf = (row: StoredRow) => decodeStoredOption(row.encoded);
  return Layer.effectContext(
    Effect.gen(function* () {
      const seeded = yield* Effect.forEach(
        options.given ?? [],
        ([id, state]) => Effect.map(encodeState(state), (encoded) => [id, encoded] as const),
        { concurrency: 1 },
      );
      const rows = yield* Ref.make(
        HashMap.fromIterable(
          Array.map([...seeded, ...(options.givenStored ?? [])], ([id, encoded]) => [
            encode(id),
            {
              encoded,
              version: Repository.initialVersion,
              versions: [{ encoded, version: Repository.initialVersion, change: seeding }],
            },
          ]),
        ),
      );
      const memory = yield* MemoryBackend;
      yield* memory.register(snapshotOf(rows));
      yield* memory.registerScan(
        Effect.map(Ref.get(rows), (all) =>
          Array.filterMap(Array.fromIterable(all), ([id, row]) =>
            Option.match(Option.filter(stateOf(row), isInstance), {
              onNone: () => Result.failVoid,
              onSome: (instance) => Result.succeed({ id, instance }),
            }),
          ),
        ),
      );
      yield* memory.registerLookup((key) =>
        Effect.map(Ref.get(rows), (all) =>
          Option.flatMap(Option.flatMap(HashMap.get(all, key), stateOf), (state) =>
            isInstance(state) ? Option.some(state.type) : Option.none(),
          ),
        ),
      );

      /** The stored row, whatever its tenant: the write guard's view. */
      const storedRow = (id: Id) => Effect.map(Ref.get(rows), HashMap.get(encode(id)));

      /** The stored row decoded, failing `StoredStateInvalid` when it no longer decodes. */
      const decoded = (id: Id, row: Pick<StoredRow, "encoded" | "version">) =>
        Effect.map(decodeStored(row.encoded), (state) => ({ state, version: row.version })).pipe(
          Effect.mapError(
            (error) =>
              new StoredStateInvalid({
                aggregate: aggregate.name,
                id: encode(id),
                message: error.message,
                cause: error,
              }),
          ),
        );

      /** The first simulated unique constraint `state` shares with another instance. */
      const violated = (key: string, state: State) =>
        Effect.map(Ref.get(rows), (all) =>
          Array.findFirst(Record.toEntries(options.unique ?? {}), ([, fields]) =>
            HashMap.some(
              all,
              (other, otherKey) =>
                otherKey !== key &&
                Option.exists(stateOf(other), (stored) =>
                  Array.every(fields, (field) => Equal.equals(stored[field], state[field])),
                ),
            ),
          ),
        );

      /** The first relationship target of `state` that is missing or outside its range. */
      const outOfRange = (state: State) => {
        const ontology = options.ontology;
        if (ontology === undefined || !isInstance(state)) {
          return Effect.succeedNone;
        }
        const inRange = (range: string) => (stored: string) =>
          Option.exists(ontology.get(stored), (type) => Array.contains(type.ancestors, range));
        return Effect.findFirst(
          Array.flatMap(ontology.targets(state), ({ relationship, ids }) =>
            Array.map(ids, (target) => ({ relationship, target })),
          ),
          ({ relationship, target }) =>
            Effect.map(
              memory.lookup(target),
              (held) => !Array.some(held, inRange(relationship.range.name)),
            ),
        );
      };

      /** Fails `ConstraintViolated` for the first constraint `state` breaks: a unique one, then a relationship. */
      const constraints = Effect.fnUntraced(function* (key: string, state: State) {
        const constraint = yield* violated(key, state);
        if (Option.isSome(constraint)) {
          const [name, fields] = constraint.value;
          return yield* new ConstraintViolated({
            aggregate: aggregate.name,
            id: key,
            constraint: name,
            table: Option.none(),
            detail: Option.some(`Key (${fields.map(String).join(", ")}) already exists.`),
          });
        }
        const target = yield* outOfRange(state);
        if (Option.isSome(target)) {
          const { relationship, target: missing } = target.value;
          return yield* new ConstraintViolated({
            aggregate: aggregate.name,
            id: key,
            constraint: relationship.constraint,
            table: Option.none(),
            detail: Option.some(
              `Key (${relationship.name})=(${missing}) is not an instance of ${relationship.range.name}.`,
            ),
          });
        }
        return yield* Effect.void;
      });

      const next = (expected: Option.Option<Repository.Version>) =>
        Option.match(expected, {
          onNone: () => Repository.initialVersion,
          onSome: (previous) => previous + 1n,
        });

      /** The save itself, run when the write applies: the version guard, the constraints, the row. */
      const guarded = Effect.fnUntraced(function* (
        key: string,
        id: Id,
        { expected, state, change }: Repository.Save<Id, State>,
        encoded: Schema.Json,
      ) {
        const row = yield* storedRow(id);
        const current = Option.map(row, (loaded) => loaded.version);
        const matches = Option.match(expected, {
          onNone: () => Option.isNone(current),
          onSome: (version) => Option.contains(current, version),
        });
        if (!matches) {
          return yield* new VersionConflict({ aggregate: aggregate.name, id: key });
        }
        yield* constraints(key, state);
        const saved = { encoded, version: next(expected) };
        const earlier = Option.match(row, { onNone: () => [], onSome: ({ versions }) => versions });
        return yield* Ref.update(
          rows,
          HashMap.set(key, { ...saved, versions: [...earlier, { ...saved, change }] }),
        );
      });

      /** What was stored, decoded and confined to the current tenant. */
      const scoped = (id: Id, stored: Option.Option<Pick<StoredRow, "encoded" | "version">>) =>
        Effect.flatMap(
          Option.match(stored, {
            onNone: () => Effect.succeedNone,
            onSome: (version) => Effect.asSome(decoded(id, version)),
          }),
          (loaded) => scopeLoaded(aggregate, id, loaded),
        );

      const versionsOf = (id: Id) =>
        Effect.map(
          storedRow(id),
          Option.match({ onNone: () => [], onSome: ({ versions }) => versions }),
        );

      const history = aggregate.History.of({
        entries: Effect.fn("Testing.history.entries")(function* (id, { before, limit }) {
          yield* scoped(id, yield* storedRow(id));

          return Array.take(
            Array.filterMap(Array.reverse(yield* versionsOf(id)), ({ version, change }) =>
              before === undefined || version < before
                ? Result.succeed({ version, change })
                : Result.failVoid,
            ),
            limit,
          );
        }),
        at: Effect.fn("Testing.history.at")(function* (id, version) {
          const stored = Array.findFirst(
            yield* versionsOf(id),
            (entry) => entry.version === version,
          );

          return Option.zipWith(
            stored,
            yield* scoped(id, stored),
            ({ change }, { state }): History.Past<State> => ({ version, change, state }),
          );
        }),
      });

      const store = aggregate.Repository.of({
        load: Effect.fn("Testing.repository.load")(function* (id) {
          return yield* scoped(id, yield* storedRow(id));
        }),
        save: Effect.fn("Testing.repository.save")(function* (write) {
          const { id, expected, state } = write;
          const key = encode(id);
          const encoded = yield* encodeState(state);
          // Checked now against committed rows, so a staged save reports them typed too.
          yield* constraints(key, state);
          yield* memory.write(guarded(key, id, write, encoded));

          return next(expected);
        }),
      });
      return Context.make(aggregate.Repository, store).pipe(
        Context.add(aggregate.History, history),
      );
    }),
  );
};

/** What {@link domainStore} holds, each map keyed by a stream's address. */
interface Streams {
  readonly heads: HashMap.HashMap<string, DomainStore.Head>;
  readonly entries: HashMap.HashMap<string, ReadonlyArray<DomainStore.Entry>>;
  /** Keyed by the address and the command's id. */
  readonly receipts: HashMap.HashMap<string, Schema.Json>;
  /** The `source`s, by model, with an entry. */
  readonly recorded: HashSet.HashSet<string>;
  readonly consumers: HashMap.HashMap<string, ReadonlyArray<string>>;
}

const addressKey = (...parts: ReadonlyArray<string>) =>
  Array.join(Array.map(parts, encodeURIComponent), "/");

/**
 * The `DomainStore` port in memory, on the backend {@link layer} or
 * {@link layerStaged} provides. Experimental.
 *
 * @category layers
 * @since 0.3.0
 */
export const domainStore: Layer.Layer<DomainStore.DomainStore, never, MemoryBackend> = Layer.effect(
  DomainStore.DomainStore,
  Effect.gen(function* () {
    const memory = yield* MemoryBackend;
    const streams = yield* Ref.make<Streams>({
      heads: HashMap.empty(),
      entries: HashMap.empty(),
      receipts: HashMap.empty(),
      recorded: HashSet.empty(),
      consumers: HashMap.empty(),
    });
    yield* memory.register(snapshotOf(streams));

    const keyOf = ({ model, source, key }: DomainStore.Address) => addressKey(model, source, key);
    const headOf = ({ heads }: Streams, address: DomainStore.Address) =>
      Option.getOrElse(HashMap.get(heads, keyOf(address)), () => DomainStore.emptyHead);
    const conflict = ({ source, key }: DomainStore.Address) =>
      new VersionConflict({ aggregate: source, id: key });
    /** Fails unless `address` is at `revision` when the write applies. */
    const guard = (address: DomainStore.Address, revision: number) =>
      Effect.flatMap(Ref.get(streams), (stored) =>
        headOf(stored, address).revision === revision
          ? Effect.void
          : Effect.fail(conflict(address)),
      );
    /** A write to the store breaks no constraint, so only a conflict is a failure of it. */
    const write = (apply: Effect.Effect<void, VersionConflict>) =>
      Effect.catchTag(memory.write(apply), "ConstraintViolated", Effect.die);
    const head = (address: DomainStore.Address) =>
      Effect.map(Ref.get(streams), (stored) => headOf(stored, address));

    return DomainStore.DomainStore.of({
      open: head,
      head,
      save: Effect.fn("Testing.domainStore.save")(function* (save) {
        const { address, expected, version, snapshot, entries } = save;
        const revision = expected + 1;
        const key = keyOf(address);
        yield* write(
          Effect.andThen(
            guard(address, expected),
            Ref.update(streams, (stored) => ({
              ...stored,
              heads: HashMap.set(stored.heads, key, { revision, version, snapshot }),
              entries: HashMap.set(stored.entries, key, [
                ...Option.getOrElse(HashMap.get(stored.entries, key), () => []),
                ...entries,
              ]),
              recorded: Array.match(entries, {
                onEmpty: () => stored.recorded,
                onNonEmpty: () =>
                  HashSet.add(stored.recorded, addressKey(address.model, address.source)),
              }),
            })),
          ),
        );

        return revision;
      }),
      confirm: (address, revision) => write(guard(address, revision)),
      entries: (address, range) =>
        Effect.map(Ref.get(streams), (stored) =>
          DomainStore.inRange(
            Option.getOrElse(HashMap.get(stored.entries, keyOf(address)), () => []),
            range,
          ),
        ),
      receipt: ({ model, source, key }, commandId) =>
        Effect.map(Ref.get(streams), ({ receipts }) =>
          HashMap.get(receipts, addressKey(model, source, key, commandId)),
        ),
      recordReceipt: (address, commandId, result) => {
        const id = addressKey(address.model, address.source, address.key, commandId);
        return write(
          Effect.flatMap(Ref.get(streams), ({ receipts }) =>
            HashMap.has(receipts, id)
              ? Effect.fail(conflict(address))
              : Ref.update(streams, (stored) => ({
                  ...stored,
                  receipts: HashMap.set(stored.receipts, id, result),
                })),
          ),
        );
      },
      hasEntries: (model, source) =>
        Effect.map(Ref.get(streams), ({ recorded: sources }) =>
          HashSet.has(sources, addressKey(model, source)),
        ),
      consumers: (model) =>
        Effect.map(Ref.get(streams), ({ consumers }) =>
          Option.getOrElse(HashMap.get(consumers, model), () => []),
        ),
      setConsumers: (model, consumers) =>
        Effect.orDie(
          write(
            Ref.update(streams, (stored) => ({
              ...stored,
              consumers: HashMap.set(stored.consumers, model, consumers),
            })),
          ),
        ),
    });
  }),
);

/**
 * Every outbox entry committed (or not yet rolled back) so far, oldest first.
 *
 * @category accessors
 * @since 0.1.0
 */
export const recorded: Effect.Effect<
  ReadonlyArray<Entry>,
  never,
  MemoryBackend
> = MemoryBackend.use((memory) => Ref.get(memory.outbox));

/** Whether a stored state is an ontology instance, as `Ontology.instance` decodes one. */
const isInstance = <A>(state: A): state is A & Type.Instance<Type.Any> =>
  Predicate.hasProperty(state, "type") &&
  Predicate.isString(state.type) &&
  Predicate.hasProperty(state, "fields") &&
  Predicate.isObject(state.fields);

/**
 * The in-memory implementation of `read`, over every instance the
 * repositories built by {@link repository} hold: `Read.evaluate` over their
 * committed rows.
 *
 * @example
 * ```ts
 * import { Aggregate, Ontology, Read, Type } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Query from "@thomasfosterau/effect-ext/Query"
 * import * as Effect from "effect/Effect"
 * import * as Layer from "effect/Layer"
 * import * as Schema from "effect/Schema"
 * import { deepStrictEqual } from "node:assert"
 *
 * const Note = Type.make("Note", { fields: { text: Schema.String } })
 * const ontology = Ontology.make([Note])
 * const Notes = Aggregate.make("Notes", { id: Schema.String, state: ontology.instance(Note), events: [] })
 * const AllNotes = Read.make("AllNotes", { ontology, type: Note })
 *
 * const backend = Testing.reads(AllNotes).pipe(
 *   Layer.provideMerge(Testing.repository(Notes, { given: [["n-1", Type.of(Note, { text: "hi" })]] })),
 *   Layer.provideMerge(Testing.layer),
 * )
 * const rows = Effect.runSync(Read.run(AllNotes, {}, Query.make()).pipe(Effect.provide(backend)))
 * deepStrictEqual(rows, [{ id: "n-1", type: "Note", text: "hi" }])
 * ```
 *
 * @category layers
 * @since 0.1.0
 */
export const reads = <
  Name extends string,
  T extends Type.Any,
  P extends Schema.Struct.Fields,
  C extends Record.ReadonlyRecord<string, Read.Computed<unknown>>,
>(
  read: Read.Read<Name, T, P, C>,
): Layer.Layer<Read.For<Name>, never, MemoryBackend> =>
  Layer.effect(
    read.Implementation,
    MemoryBackend.useSync((memory) =>
      read.Implementation.of({
        run: (params, query, options) =>
          Effect.map(memory.instances, (instances) =>
            Read.evaluate(read, instances, params, query, options),
          ),
      }),
    ),
  );

/** The conformance fixture's types: people, works, articles and the publication trait. */
const Person = Type.make("Person", {
  fields: {
    name: Schema.String,
    nickname: Schema.Option(Schema.String),
    address: Schema.Struct({ city: Schema.String, postcode: Schema.Option(Schema.String) }),
  },
});

const Publication = Trait.make("Publication", {
  fields: { publishedAt: Schema.Option(Schema.Finite) },
  computed: (field) => ({
    isPublished: field(Schema.Boolean, (fields) => Option.isSome(fields.publishedAt)),
  }),
});

const Work = Type.make("Work", {
  fields: {
    title: Schema.String,
    rating: Schema.Finite,
    author: Relationship.one("Person", { inverse: "works" }),
  },
  traits: [Publication],
});

const Article = Type.make("Article", {
  supertypes: [Work],
  fields: {
    words: Schema.Finite,
    cites: Relationship.many("Work", { inverse: "citedBy" }),
  },
});

const Notice = Type.make("Notice", {
  fields: { headline: FieldRole.translatable(Schema.String), pinned: Schema.Boolean },
});

const fixtureOntology = Ontology.make([Person, Work, Article, Notice]);

const People = Read.make("Conformance.People", { ontology: fixtureOntology, type: Person });

const Works = Read.make("Conformance.Works", {
  ontology: fixtureOntology,
  type: Work,
  computed: (field) => ({ shouted: field(Schema.String, (work) => work.title.toUpperCase()) }),
});

const ByAuthor = Read.make("Conformance.ByAuthor", {
  ontology: fixtureOntology,
  type: Work,
  parameters: { author: Schema.String },
}).where(({ author }, work) => work.eq("author", author));

const PublishedWorks = Read.make("Conformance.PublishedWorks", {
  ontology: fixtureOntology,
  type: Work,
}).where((_, work) => work.eq("isPublished", true));

const Articles = Read.make("Conformance.Articles", {
  ontology: fixtureOntology,
  type: Article,
  supertypes: [Works],
  computed: (field) => ({
    minutes: field(Schema.Finite, (article) => Math.ceil(article.words / 200)),
  }),
});

const PublishedArticles = Read.make("Conformance.PublishedArticles", {
  ontology: fixtureOntology,
  type: Article,
  supertypes: [Works, PublishedWorks],
});

const Notices = Read.make("Conformance.Notices", { ontology: fixtureOntology, type: Notice });

const tag = (value: string): Locale.Tag => Locale.Tag.make(value);

const notice = (
  headline: string,
  base: string,
  facets: Record.ReadonlyRecord<string, string>,
): Type.Instance<typeof Notice> => ({
  ...Type.of(Notice, { headline, pinned: false }),
  localisation: {
    base: tag(base),
    revision: 0,
    facets: Record.fromEntries(
      Array.map(Record.toEntries(facets), ([locale, text]) => [
        tag(locale),
        { fields: { headline: text }, revision: 0, lineage: Option.none() },
      ]),
    ),
  },
});

const person = (
  name: string,
  nickname: Option.Option<string>,
  city: string,
  postcode: Option.Option<string>,
) => Type.of(Person, { name, nickname, address: { city, postcode } });

const fixtureInstances: ReadonlyArray<Read.Stored> = [
  { id: "u-1", instance: person("Ada", Option.some("Countess"), "London", Option.none()) },
  { id: "u-2", instance: person("Bo", Option.none(), "Paris", Option.none()) },
  { id: "u-3", instance: person("Cy", Option.none(), "Oslo", Option.some("0150")) },
  {
    id: "w-1",
    instance: Type.of(Work, {
      title: "Engines",
      rating: 5,
      author: "u-1",
      publishedAt: Option.some(10),
    }),
  },
  {
    id: "w-2",
    instance: Type.of(Work, {
      title: "Notes",
      rating: 3,
      author: "u-2",
      publishedAt: Option.none(),
    }),
  },
  {
    id: "a-1",
    instance: Type.of(Article, {
      title: "Analytical",
      rating: 4,
      author: "u-1",
      publishedAt: Option.some(20),
      words: 900,
      cites: ["w-1"],
    }),
  },
  {
    id: "a-2",
    instance: Type.of(Article, {
      title: "Brief",
      rating: 3,
      author: "u-2",
      publishedAt: Option.none(),
      words: 120,
      cites: ["w-1", "a-1"],
    }),
  },
  { id: "n-1", instance: notice("Rain", "en", { fr: "Pluie", "de-CH": "Regen" }) },
  { id: "n-2", instance: notice("Soleil", "fr", { en: "Sun" }) },
  { id: "n-3", instance: Type.of(Notice, { headline: "Wind", pinned: true }) },
];

/**
 * One check of the read conformance suite: a read, its parameters and a
 * query, and the ids of the rows every implementation returns, in order when
 * `ordered`.
 *
 * @category conformance
 * @since 0.1.0
 */
export interface ReadCase {
  readonly name: string;
  readonly read: Read.Any;
  readonly params: Read.ParamsOf<Read.Any>;
  readonly query: Query.Query<unknown>;
  readonly expected: ReadonlyArray<string>;
  readonly ordered: boolean;
  /** The locale preferences the read runs with, if any. */
  readonly options: Read.RunOptions;
}

/**
 * A case whose rows differed from the in-memory implementation's.
 *
 * @category conformance
 * @since 0.1.0
 */
export interface ReadMismatch {
  readonly name: string;
  readonly reason: string;
}

interface Spec<A> {
  readonly filter?: Query.Filter<A>;
  readonly sort?: ReadonlyArray<Query.Sort<A>>;
  readonly offset?: number;
  readonly limit?: number;
}

const readCase = <Rd extends Read.Any>(
  name: string,
  read: Rd,
  params: Read.ParamsOf<Rd>,
  spec: (row: Query.Fields<Read.RowOf<Rd>>) => Spec<Read.RowOf<Rd>>,
  expected: ReadonlyArray<string>,
  ordered = false,
  options: Read.RunOptions = {},
): ReadCase => {
  const { filter = Query.all, sort = [], offset = 0, limit } = spec(Query.fields());
  const expr: Query.Expr = filter;
  return {
    name,
    read,
    params,
    query: {
      filter: expr,
      sort: Array.map(sort, ({ field, direction }) => ({ field, direction })),
      offset,
      limit: Option.fromUndefinedOr(limit),
    },
    expected,
    ordered,
    options,
  };
};

const named = <A>() => Query.fields<A>();
const byName = named<{ readonly name: string }>();
const byTitle = named<{ readonly title: string }>();
const byRating = named<{ readonly rating: number }>();
const byHeadline = named<{ readonly headline: string }>();

const readCases: ReadonlyArray<ReadCase> = [
  readCase("every instance", People, {}, () => ({}), ["u-1", "u-2", "u-3"]),
  readCase("the extent", Works, {}, () => ({}), ["w-1", "w-2", "a-1", "a-2"]),
  readCase("eq", Works, {}, (fields) => ({ filter: fields.eq("title", "Notes") }), ["w-2"]),
  readCase("ne", Works, {}, (fields) => ({ filter: fields.ne("rating", 3) }), ["w-1", "a-1"]),
  readCase("gte", Works, {}, (fields) => ({ filter: fields.gte("rating", 4) }), ["w-1", "a-1"]),
  readCase("lt", Works, {}, (fields) => ({ filter: fields.lt("rating", 4) }), ["w-2", "a-2"]),
  readCase("oneOf", Works, {}, (fields) => ({ filter: fields.oneOf("rating", [3, 5]) }), [
    "w-1",
    "w-2",
    "a-2",
  ]),
  readCase("contains", Works, {}, (fields) => ({ filter: fields.contains("title", "n") }), [
    "w-1",
    "a-1",
  ]),
  readCase("startsWith", Works, {}, (fields) => ({ filter: fields.startsWith("title", "B") }), [
    "a-2",
  ]),
  readCase("endsWith", Works, {}, (fields) => ({ filter: fields.endsWith("title", "es") }), [
    "w-1",
    "w-2",
  ]),
  readCase(
    "eq on an Option",
    People,
    {},
    (fields) => ({ filter: fields.eq("nickname", "Countess") }),
    ["u-1"],
  ),
  readCase(
    "ne never matches None",
    People,
    {},
    (fields) => ({ filter: fields.ne("nickname", "Countess") }),
    [],
  ),
  readCase("isSome", People, {}, (fields) => ({ filter: fields.isSome("nickname") }), ["u-1"]),
  readCase("isNone", People, {}, (fields) => ({ filter: fields.isNone("nickname") }), [
    "u-2",
    "u-3",
  ]),
  readCase(
    "a nested path",
    People,
    {},
    (fields) => ({ filter: fields.eq("address.city", "Paris") }),
    ["u-2"],
  ),
  readCase(
    "an Option inside a path",
    People,
    {},
    (fields) => ({ filter: fields.isSome("address.postcode") }),
    ["u-3"],
  ),
  readCase(
    "and, or and not",
    Works,
    {},
    (fields) => ({
      filter: Query.or(
        Query.and(fields.eq("rating", 3), Query.not(fields.eq("title", "Brief"))),
        fields.eq("title", "Engines"),
      ),
    }),
    ["w-1", "w-2"],
  ),
  readCase(
    "exists through a relationship",
    Works,
    {},
    () => ({ filter: Query.exists("author", byName.eq("name", "Ada")) }),
    ["w-1", "a-1"],
  ),
  readCase(
    "exists through an inverse",
    People,
    {},
    () => ({ filter: Query.exists("works", byRating.gte("rating", 4)) }),
    ["u-1"],
  ),
  readCase(
    "not exists",
    People,
    {},
    () => ({ filter: Query.not(Query.exists("works", Query.all)) }),
    ["u-3"],
  ),
  readCase(
    "exists through an inverse of a many relationship",
    Works,
    {},
    () => ({ filter: Query.exists("citedBy", byTitle.eq("title", "Brief")) }),
    ["w-1", "a-1"],
  ),
  readCase(
    "nested exists",
    Articles,
    {},
    () => ({ filter: Query.exists("cites", Query.exists("author", byName.eq("name", "Ada"))) }),
    ["a-1", "a-2"],
  ),
  readCase("a computed field", Works, {}, (fields) => ({ filter: fields.eq("shouted", "NOTES") }), [
    "w-2",
  ]),
  readCase(
    "a trait's computed field",
    Works,
    {},
    (fields) => ({ filter: fields.eq("isPublished", true) }),
    ["w-1", "a-1"],
  ),
  readCase(
    "sorted, ties broken",
    Works,
    {},
    (fields) => ({ sort: [fields.desc("rating"), fields.asc("title")] }),
    ["w-1", "a-1", "a-2", "w-2"],
    true,
  ),
  readCase(
    "None sorts first",
    People,
    {},
    (fields) => ({ sort: [fields.asc("nickname"), fields.asc("name")] }),
    ["u-2", "u-3", "u-1"],
    true,
  ),
  readCase(
    "a window",
    Works,
    {},
    (fields) => ({ sort: [fields.asc("title")], offset: 1, limit: 2 }),
    ["a-2", "w-1"],
    true,
  ),
  readCase(
    "sorted by a computed field",
    Articles,
    {},
    (fields) => ({ sort: [fields.desc("minutes")] }),
    ["a-1", "a-2"],
    true,
  ),
  readCase("parameters", ByAuthor, { author: "u-2" }, () => ({}), ["w-2", "a-2"]),
  readCase(
    "parameters and a query",
    ByAuthor,
    { author: "u-1" },
    (fields) => ({ filter: fields.lt("rating", 5) }),
    ["a-1"],
  ),
  readCase("a read's own filter", PublishedWorks, {}, () => ({}), ["w-1", "a-1"]),
  readCase("a supertype read's filter", PublishedArticles, {}, () => ({}), ["a-1"]),
  readCase(
    "a supertype read's computed field",
    Articles,
    {},
    (fields) => ({ filter: fields.eq("shouted", "BRIEF") }),
    ["a-2"],
  ),
  readCase(
    "a translatable field in the preferred locale",
    Notices,
    {},
    () => ({ filter: byHeadline.eq("headline", "Pluie") }),
    ["n-1"],
    false,
    { locales: ["fr"] },
  ),
  readCase(
    "a preferred locale's prefix",
    Notices,
    {},
    () => ({ filter: byHeadline.eq("headline", "Regen") }),
    ["n-1"],
    false,
    { locales: ["de-CH-1996", "fr"] },
  ),
  readCase(
    "the base locale when no preference matches",
    Notices,
    {},
    (fields) => ({ sort: [fields.asc("headline")] }),
    ["n-1", "n-2", "n-3"],
    true,
    { locales: ["ja"] },
  ),
  readCase(
    "sorted in the served locale",
    Notices,
    {},
    (fields) => ({ sort: [fields.desc("headline")] }),
    ["n-3", "n-2", "n-1"],
    true,
    { locales: ["en"] },
  ),
];

/**
 * The read conformance suite every backend's read implementation passes: an
 * ontology of people, works and articles (with a trait, relationships,
 * inverses, `Option` and nested fields), the instances to seed, the reads
 * declared over them and the cases to run. It is plain Effect, not tied to a
 * test runner: seed `instances` in the backend, then run {@link verifyReads}
 * and expect no mismatches.
 *
 * @category conformance
 * @since 0.1.0
 */
export const readConformance = {
  ontology: fixtureOntology,
  types: { Person, Work, Article, Notice },
  traits: { Publication },
  reads: { People, Works, ByAuthor, PublishedWorks, Articles, PublishedArticles, Notices },
  instances: fixtureInstances,
  cases: readCases,
} as const;

type AnyRow = Read.RowOf<Read.Any>;

const idsOf = (rows: ReadonlyArray<AnyRow>): ReadonlyArray<string> =>
  Array.map(rows, (row) => (Predicate.isString(row["id"]) ? row["id"] : "?"));

const sameRows = (ordered: boolean, left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
  ordered
    ? Array.makeEquivalence(Equal.asEquivalence<string>())(left, right)
    : left.length === right.length && Array.every(left, (id) => Array.contains(right, id));

/**
 * Runs every case of {@link readConformance} through `run` (a backend's read
 * implementation, over the fixture's instances, given the query
 * `Read.narrow` builds, as `Read.run` gives it) and through the in-memory
 * one, and reports each case whose ids differ from the expected ones or
 * whose rows differ (by `Equal`) from the in-memory implementation's.
 *
 * @example
 * ```ts
 * import { Read } from "@thomasfosterau/effect-domain"
 * import * as Testing from "@thomasfosterau/effect-domain/Testing"
 * import * as Effect from "effect/Effect"
 * import { deepStrictEqual } from "node:assert"
 *
 * const { instances } = Testing.readConformance
 * const inMemory = Testing.verifyReads((read, params, query, options) =>
 *   Effect.succeed(Read.evaluate(read, instances, params, query, options)),
 * )
 * deepStrictEqual(Effect.runSync(inMemory), [])
 * ```
 *
 * @category conformance
 * @since 0.1.0
 */
export const verifyReads = <E, Rq>(
  run: (
    read: Read.Any,
    params: Read.ParamsOf<Read.Any>,
    query: Query.Query<unknown>,
    options: Read.RunOptions,
  ) => Effect.Effect<ReadonlyArray<AnyRow>, E, Rq>,
): Effect.Effect<ReadonlyArray<ReadMismatch>, E, Rq> =>
  Effect.map(
    Effect.forEach(
      readCases,
      (each) =>
        Effect.map(
          run(
            each.read,
            each.params,
            Read.narrow(each.read, each.params, each.query, Option.none()),
            each.options,
          ),
          (rows): Option.Option<ReadMismatch> => {
            const ids = idsOf(rows);
            if (!sameRows(each.ordered, ids, each.expected)) {
              return Option.some({
                name: each.name,
                reason: `expected ${each.expected.join(", ") || "no rows"}, got ${ids.join(", ") || "no rows"}`,
              });
            }
            const expected = Read.evaluate(
              each.read,
              fixtureInstances,
              each.params,
              each.query,
              each.options,
            );
            const differing = Array.findFirst(ids, (id) => {
              const byId = (row: AnyRow) => row["id"] === id;
              return Option.isSome(
                Option.filter(
                  Option.zipWith(
                    Array.findFirst(rows, byId),
                    Array.findFirst(expected, byId),
                    (left, right) => [left, right] as const,
                  ),
                  ([first, second]) => !Equal.equals(first, second),
                ),
              );
            });
            return Option.map(differing, (id) => ({
              name: each.name,
              reason: `row ${id} differs from the in-memory implementation's`,
            }));
          },
        ),
      { concurrency: 1 },
    ),
    Array.getSomes,
  );
