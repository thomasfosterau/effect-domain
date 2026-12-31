/**
 * One model on the platform: each store Alchemy's kernel talks to, over the
 * kernel's own ports. A command, the views it feeds and the policies it
 * triggers all run in one transaction.
 */
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import type * as AlchemyDecision from "@alchemy.run/domain/Decision";
import * as Alchemy from "@alchemy.run/domain/Platform";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Aggregate, Tagged } from "../../Aggregate.ts";
import type { Address, DomainStore, Entry, Head } from "../../DomainStore.ts";
import {
  type ConstraintViolated,
  ModelNotHostable,
  TransientFailure,
  VersionConflict,
} from "../../Errors.ts";
import * as History from "../../History.ts";
import type { Outbox } from "../../Outbox.ts";
import type * as Repository from "../../Repository.ts";
import * as Stamp from "../../Stamp.ts";
import { InTransaction, type Transaction } from "../../Transaction.ts";
import { currentCommit } from "../aggregate/send.ts";
import { drain, enqueue } from "./frame.ts";
import {
  aggregateRules,
  decisionRules,
  decodeJson,
  encodeJson,
  type Sent,
  tagOf,
} from "./rules.ts";

/** A kernel aggregate made from an Alchemy one, with its types erased, and its repository. */
export interface Stored {
  readonly aggregate: Aggregate<string, string, unknown, Tagged, Tagged, unknown>;
  readonly repository: Repository.Repository<string, unknown>;
}

/** What every model on one platform runs on. */
export interface Backend {
  /** The application's transaction, with a frame at each level. */
  readonly transaction: Transaction["Service"];
  readonly store: DomainStore["Service"];
  readonly outbox: Outbox["Service"];
  readonly stored: Record.ReadonlyRecord<string, Stored>;
  readonly attempts: number;
  readonly maxDepth: number;
  readonly pollInterval: Duration.Input;
}

type Conflict = VersionConflict | TransientFailure;

/** Whether a failure is one that running the transaction again can get past. */
const isConflict = Schema.is(Schema.Union([VersionConflict, TransientFailure]));

/**
 * Turns a conflict that reached an Alchemy client, whose errors are only the
 * command's rejections, from a defect back into a failure.
 */
export const surfaceFailures = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | Conflict, R> =>
  Effect.catchCauseFilter(
    effect,
    (cause) => Result.filterOrFail(Cause.findDefect(cause), isConflict, () => cause),
    (conflict) => Effect.fail(conflict),
  );

/** A command was refused: fails its transaction, so that nothing it did stays. */
class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "effect-domain/DomainPlatform/Refused",
  { rejection: Schema.Unknown },
) {}

const rejected = ({ rejection }: Refused) => ({ _tag: "Rejected" as const, rejection });

/** A conflict a staged transaction has already run again for; more attempts would repeat its own. */
const wasRetried = (failure: Conflict) =>
  Schema.is(TransientFailure)(failure) && Schema.is(VersionConflict)(failure.cause);

const hasFields = (
  schema: Schema.Top,
): schema is Schema.Top & { readonly fields: Schema.Struct.Fields } =>
  Predicate.hasProperty(schema, "fields");
const hasMembers = (
  schema: Schema.Top,
): schema is Schema.Top & { readonly members: ReadonlyArray<Schema.Top> } =>
  Predicate.hasProperty(schema, "members");

/** What Alchemy hands a platform to store is JSON, which it types `unknown`. */
// SAFETY: Alchemy's kernel makes each with `Schema.toCodecJson`, or from numbers and strings.
const stored = (json: Alchemy.Json) => json as Schema.Json;

/** An instance opened for a command: where it is, and how it stands. */
interface Opened {
  readonly host: AggregateHost;
  readonly id: string;
  readonly stream: string;
  readonly address: Address;
  readonly head: Head;
  readonly loaded: Option.Option<Repository.Loaded<unknown>>;
  /** Its encoded state, or `null` when it has none. */
  readonly state: Alchemy.Json;
}

/** What a command decided for one instance. */
interface Decided {
  readonly state: Alchemy.Json;
  readonly version: number;
  readonly events: ReadonlyArray<Alchemy.StoredEvent>;
}

/** A command's class, with the rejections a broken constraint may become, and its value. */
interface Command extends Sent {
  readonly class: AlchemyDecision.Any["command"];
}

/** Everything a hosted aggregate needs to be read and written. */
interface AggregateHost extends Stored {
  readonly kit: Alchemy.AggregateKit;
  readonly decodeId: (id: string) => Effect.Effect<string>;
  readonly decodeState: (state: Alchemy.Json) => Effect.Effect<unknown>;
  readonly encodeState: (state: unknown) => Effect.Effect<Schema.Json>;
  readonly check: ReturnType<typeof aggregateRules>;
}

export const makeModel = (
  backend: Backend,
  model: string,
  /** Keep the repository of the aggregate named so to this model, or die. */
  claim: (aggregate: string) => Effect.Effect<void>,
): Alchemy.ModelHost => {
  const { transaction, store, outbox } = backend;
  const aggregates = MutableHashMap.empty<string, AggregateHost>();

  const unhostable = (message: string) => Effect.die(new ModelNotHostable({ model, message }));

  /**
   * Run `work` in a transaction, or in a savepoint of the open one. A conflict
   * runs a transaction opened here again, which a command's receipt makes safe;
   * inside another, it is a defect for whoever opened that one (`surfaceFailures`).
   */
  const atomically = <A, E>(
    work: Effect.Effect<A, E, InTransaction>,
  ): Effect.Effect<A, Exclude<E, Conflict>> =>
    Effect.flatMap(Effect.serviceOption(InTransaction), (open) => {
      const once = transaction.atomically(work);
      const settled: Effect.Effect<A, E | Conflict> = Option.isSome(open)
        ? once
        : surfaceFailures(once).pipe(
            Effect.retry({
              times: backend.attempts - 1,
              while: (error) => isConflict(error) && !wasRetried(error),
            }),
          );
      return settled.pipe(
        Effect.catch((error): Effect.Effect<never, Exclude<E, Conflict>> =>
          isConflict(error)
            ? Effect.die(error)
            : // SAFETY: narrowing leaves a type parameter whole, but this is no conflict.
              Effect.fail(error as Exclude<E, Conflict>),
        ),
      );
    });

  /** Run a delivery's `work` in the transaction that delivers it. */
  const delivered = <A>(work: Effect.Effect<A, Conflict, InTransaction>): Effect.Effect<A> =>
    Effect.flatMap(Effect.serviceOption(InTransaction), (open) =>
      Effect.orDie(
        Option.match(open, {
          onNone: () => Effect.die("a delivery ran outside its transaction"),
          onSome: (inside) => Effect.provideService(work, InTransaction, inside),
        }),
      ),
    );

  /** Handle a command: decide and save, then run the deliveries before the transaction ends. */
  const handled = <A>(
    work: Effect.Effect<A, Refused | Conflict, InTransaction>,
  ): Effect.Effect<A | ReturnType<typeof rejected>> =>
    Effect.catchTag(
      atomically(Effect.tap(work, () => drain)),
      "effect-domain/DomainPlatform/Refused",
      (refused) => Effect.succeed(rejected(refused)),
    );

  const addressOf = (source: string, key: string): Address => ({ model, source, key });
  const instanceAddress = (name: string, id: string) => addressOf(`aggregate/${name}`, id);

  const load = Effect.fnUntraced(function* (host: AggregateHost, id: string) {
    const loaded = yield* Effect.catchTags(host.repository.load(yield* host.decodeId(id)), {
      CrossTenantAccess: Effect.die,
      StoredStateInvalid: Effect.die,
    });
    const state = yield* Option.match(loaded, {
      onNone: () => Effect.succeed(null),
      onSome: (current) => host.encodeState(current.state),
    });

    return { loaded, state };
  });

  /** Read an instance to decide on it: its stream first, which locks it where the database can. */
  const open = Effect.fnUntraced(function* (host: AggregateHost, id: string) {
    const address = instanceAddress(host.kit.name, id);
    const head = yield* store.open(address);
    const current = yield* load(host, id);

    return { host, id, stream: `${host.kit.name}/${id}`, address, head, ...current };
  });

  /** The rejection a broken constraint is declared to become, or a defect (`AGG-003`). */
  const refuse = Effect.fnUntraced(function* (
    { host, id }: Opened,
    violation: ConstraintViolated,
    state: unknown,
    command: Command,
  ) {
    const rejection = yield* Option.match(
      Record.get(host.aggregate.constraints, violation.constraint),
      {
        onNone: () => Effect.die(violation),
        onSome: (reject) => Effect.succeed(reject(violation, { id, state })),
      },
    );
    const declared = Array.findFirst(command.class.rejects, (each) => Schema.is(each)(rejection));
    return yield* Option.match(declared, {
      onNone: () => Effect.die(violation),
      onSome: (rejects) =>
        Effect.flatMap(encodeJson(rejects)(rejection), (json) =>
          Effect.fail(new Refused({ rejection: json })),
        ),
    });
  });

  /** Check what a command decided for an instance, then save it and record its events. */
  const commit = Effect.fnUntraced(function* (
    opened: Opened,
    decided: Decided,
    command: Command,
    now: number,
  ) {
    const { host, id, stream, address, head, loaded } = opened;
    const events = Array.map(decided.events, ({ event }) => event);
    yield* host.check({ stream, before: opened.state, after: decided.state, events }, command);
    const state = yield* host.decodeState(decided.state);
    const { actor } = yield* currentCommit;
    const details = yield* Effect.serviceOption(History.CurrentDetails);
    const version = yield* host.repository
      .save({
        id: yield* host.decodeId(id),
        expected: Option.map(loaded, (current) => current.version),
        state,
        change: {
          action: Option.isNone(loaded) ? "create" : "update",
          at: DateTime.makeUnsafe(now),
          actor,
          details: Option.getOrElse(details, () => History.noDetails),
        },
      })
      .pipe(
        Effect.catchTag("ConstraintViolated", (violation) =>
          refuse(opened, violation, state, command),
        ),
      );
    yield* store.save({
      address,
      expected: head.revision,
      version: decided.version,
      snapshot: Option.none(),
      entries: Array.map(decided.events, (row): Entry => ({
        seq: row.envelope.seq,
        value: stored(row),
      })),
    });
    return yield* outbox.record({
      aggregate: host.kit.name,
      id,
      version,
      events: yield* Effect.forEach(
        events,
        (payload) => Effect.map(tagOf(payload), (_tag) => ({ _tag, payload })),
        { concurrency: 1 },
      ),
    });
  });

  /** An instance's stored events past `after`. */
  const eventsOf = (address: Address, after: number, limit?: number) =>
    Effect.map(
      store.entries(address, { after, ...(limit !== undefined && { limit }) }),
      // SAFETY: only `commit` writes an instance's entries, each a `StoredEvent`.
      Array.map(({ value }) => value as unknown as Alchemy.StoredEvent),
    );

  /** Answer a command id seen before with what it did then (`IDEM-002`). */
  const resent = Effect.fnUntraced(function* (
    { address, stream }: Opened,
    result: Alchemy.StoredResult,
    meta: AlchemyAggregate.SendMeta,
  ): Effect.fn.Return<Alchemy.SendResult, TransientFailure, InTransaction> {
    if (Alchemy.reusedBy(result, meta)) {
      return { _tag: "Reused", commandId: meta.commandId };
    }
    const events =
      Predicate.isTagged(result, "Accepted") && "stored" in result && result.stored.count > 0
        ? yield* eventsOf(address, result.stored.version - result.stored.count, result.stored.count)
        : [];

    return Alchemy.sendResultOf(stream, result, events);
  });

  const commandClass = (aggregate: AlchemyAggregate.Any, command: Alchemy.Json) =>
    Effect.flatMap(tagOf(command), (tag) =>
      Effect.orDie(
        Effect.fromOption(
          Array.findFirst(aggregate.definition.commands, (each) => each.tag === tag),
        ),
      ),
    );

  const sendTo = (aggregate: AlchemyAggregate.Any, host: AggregateHost) =>
    Effect.fnUntraced(function* (
      id: string,
      command: Alchemy.Json,
      meta: AlchemyAggregate.SendMeta,
    ): Effect.fn.Return<Alchemy.SendResult, Refused | Conflict, InTransaction> {
      const { kit } = host;
      const opened = yield* open(host, id);
      const { address, head, state, stream } = opened;
      const receipt = yield* store.receipt(address, meta.commandId);
      if (Option.isSome(receipt)) {
        // SAFETY: only this handler writes an instance's receipts, each a `StoredResult`.
        return yield* resent(opened, receipt.value as unknown as Alchemy.StoredResult, meta);
      }
      const now = yield* Clock.currentTimeMillis;
      const result = yield* kit.handle({ ...meta, id, state, version: head.version, command, now });
      if (Predicate.isTagged(result, "Rejected")) {
        return yield* new Refused({ rejection: result.rejection });
      }
      const { version, events, reply } = result;
      yield* Array.match(events, {
        onEmpty: () => store.confirm(address, head.revision),
        onNonEmpty: () =>
          Effect.flatMap(commandClass(aggregate, command), (sent) =>
            commit(opened, result, { class: sent, value: command }, now),
          ),
      });
      yield* store.recordReceipt(
        address,
        meta.commandId,
        stored(Alchemy.storedResult(version, events.length, reply, meta.fingerprint)),
      );
      yield* enqueue(result.deliveries, kit.deliver, backend.maxDepth);

      return {
        _tag: "Accepted",
        receipt: { stream, version, events: Array.map(events, ({ event }) => event), reply },
      };
    });

  const unscheduled = Effect.die(
    new ModelNotHostable({ model, message: "scheduled commands are not supported yet" }),
  );

  /** Rows after `after`, then new ones as polling finds them. */
  const polled = <A>(
    after: number,
    rowsAfter: (seq: number) => Effect.Effect<ReadonlyArray<A>>,
    seqOf: (row: A) => number,
  ) =>
    Stream.paginate({ after, wait: false }, (cursor) =>
      Effect.map(
        Effect.delay(rowsAfter(cursor.after), cursor.wait ? backend.pollInterval : 0),
        (rows) => {
          const last = Option.match(Array.last(rows), {
            onNone: () => cursor.after,
            onSome: seqOf,
          });
          return [rows, Option.some({ after: last, wait: true })] as const;
        },
      ),
    );

  /** What `read` gives, then each new version of it as polling finds one. */
  const watched = <A extends { readonly version: number }>(read: Effect.Effect<A>) =>
    Stream.changesWith(
      Stream.fromEffectSchedule(read, Schedule.spaced(backend.pollInterval)),
      (before, after) => before.version === after.version,
    );

  /** The fields `send` stamps on a rooted aggregate, which nothing would fill or check here. */
  const stampedFields = (state: Schema.Top): ReadonlyArray<string> =>
    Array.flatMap(hasMembers(state) ? state.members : [state], (each) =>
      hasFields(each)
        ? Array.map(
            Array.filter(Record.toEntries(each.fields), ([, field]) =>
              Option.isSome(Stamp.kindOf(field)),
            ),
            ([name]) => name,
          )
        : [],
    );

  const hostAggregate: Alchemy.ModelHost["aggregate"] = Effect.fnUntraced(
    function* (aggregate, kit) {
      const { definition, aggregateName: name } = aggregate;
      const given = Record.get(backend.stored, name);
      if (Option.isNone(given)) {
        return yield* unhostable(`${name} is not one of the aggregates given to the platform`);
      }
      // Asked for by schema: `onConstraint` makes a new aggregate of the same ones.
      if (given.value.aggregate.state !== definition.state) {
        return yield* unhostable(`the platform was given another aggregate named ${name}`);
      }
      const stamps = stampedFields(definition.state);
      if (Array.isReadonlyArrayNonEmpty(stamps)) {
        return yield* unhostable(
          `${name} has stamped fields (${Array.join(stamps, ", ")}), which are not supported yet`,
        );
      }
      yield* claim(name);

      const decodeId = decodeJson(definition.id);
      const host: AggregateHost = {
        ...given.value,
        kit,
        // SAFETY: an Alchemy aggregate's id decodes to a string.
        decodeId: (id) => decodeId(id) as Effect.Effect<string>,
        decodeState: decodeJson(definition.state),
        encodeState: encodeJson(definition.state),
        check: aggregateRules(aggregate, kit),
      };
      MutableHashMap.set(aggregates, name, host);
      const send = sendTo(aggregate, host);
      // The version is read first, so that a state read later is never older than it.
      const state = (id: string) =>
        atomically(
          Effect.flatMap(store.head(instanceAddress(name, id)), ({ version }) =>
            Effect.map(load(host, id), (current) => ({ state: current.state, version })),
          ),
        );
      const eventsAfter = (id: string, after: number) =>
        atomically(eventsOf(instanceAddress(name, id), after));
      return {
        send: (id, command, meta) => handled(send(id, command, meta)),
        schedule: () => unscheduled,
        unschedule: () => unscheduled,
        state,
        events: (id) => eventsAfter(id, 0),
        changes: (id) => watched(state(id)),
        tail: (id, after) =>
          polled(
            after,
            (seq) => eventsAfter(id, seq),
            ({ envelope }) => envelope.seq,
          ),
      };
    },
  );

  const hostDecision: Alchemy.ModelHost["decision"] = (decision, kit) =>
    Effect.sync(() => {
      const address = addressOf(`decision/${kit.name}`, "");
      const check = decisionRules(decision);
      const hostOf = (name: string) =>
        Effect.orDie(Effect.fromOption(MutableHashMap.get(aggregates, name)));
      /** The events of an earlier receipt, wherever they were recorded. */
      const readBack = (stream: string, seqs: ReadonlyArray<number>) => {
        const [name = "", ...id] = stream.split("/");
        return Effect.map(
          delivered(eventsOf(instanceAddress(name, Array.join(id, "/")), Math.min(...seqs) - 1)),
          Array.filter(({ envelope }) => Array.contains(seqs, envelope.seq)),
        );
      };
      const send = Effect.fnUntraced(function* (
        command: Alchemy.Json,
        meta: AlchemyAggregate.SendMeta,
      ): Effect.fn.Return<Alchemy.DecisionResult, Refused | Conflict, InTransaction> {
        const reads = yield* kit.reads(command);
        // In stream order, as `reads` gives them, so two decisions lock alike.
        const opened = yield* Effect.forEach(
          reads,
          ({ aggregate, id }) => Effect.flatMap(hostOf(aggregate), (host) => open(host, id)),
          { concurrency: 1 },
        );
        const seen = yield* store.receipt(address, meta.commandId);
        if (Option.isSome(seen)) {
          const receipt = yield* Alchemy.decisionReceiptOf(
            // SAFETY: only this handler writes a decision's receipts.
            seen.value as unknown as Alchemy.DecisionReceiptJson,
            readBack,
          );
          return { _tag: "Accepted", receipt };
        }
        const now = yield* Clock.currentTimeMillis;
        const states = Array.zipWith(reads, opened, (read, { state, head }) => ({
          ...read,
          state,
          version: head.version,
        }));
        const result = yield* kit.decide({ ...meta, command, now, states });
        if (Predicate.isTagged(result, "Rejected")) {
          return yield* new Refused({ rejection: result.rejection });
        }
        const { receipt, correlationId, trace, writes } = result;
        /** Each instance read, with what the decision made of it, if it recorded anything there. */
        const steps = yield* Effect.forEach(
          Array.zip(opened, writes),
          ([instance, { events, version, id }]) => {
            const { state } = instance;
            const recorded = Array.isReadonlyArrayEmpty(events)
              ? Effect.succeedNone
              : Effect.asSome(
                  instance.host.kit.record({
                    id,
                    state,
                    version,
                    events,
                    commandId: meta.commandId,
                    now,
                    correlationId,
                    ...(trace !== undefined && { trace }),
                  }),
                );
            return Effect.map(recorded, (decided) => ({ instance, decided }));
          },
          { concurrency: 1 },
        );
        yield* check(
          command,
          receipt.events,
          Record.fromIterableWith(steps, ({ instance: { state, stream }, decided }) => [
            stream,
            {
              before: state,
              after: Option.match(decided, { onNone: () => state, onSome: (each) => each.state }),
            },
          ]),
        );
        const sent: Command = { class: decision.command, value: command };
        yield* Effect.forEach(
          steps,
          ({ instance, decided }) =>
            Option.match(decided, {
              onNone: () => store.confirm(instance.address, instance.head.revision),
              onSome: (each) => commit(instance, each, sent, now),
            }),
          { concurrency: 1, discard: true },
        );
        yield* store.recordReceipt(
          address,
          meta.commandId,
          stored(Alchemy.storedDecisionReceipt(receipt)),
        );
        yield* Effect.forEach(
          steps,
          ({ instance, decided }) =>
            enqueue(
              Option.match(decided, { onNone: () => [], onSome: (each) => each.deliveries }),
              instance.host.kit.deliver,
              backend.maxDepth,
            ),
          { concurrency: 1, discard: true },
        );

        return { _tag: "Accepted", receipt };
      });
      return { send: (command, meta) => handled(send(command, meta)) };
    });

  const hostView: Alchemy.ModelHost["view"] = (_view, kit) =>
    Effect.sync(() => {
      const at = (key: string) => addressOf(`view/${kit.name}`, key);
      const snapshotOf = ({ snapshot }: Head) =>
        Option.match(snapshot, {
          onNone: () => Alchemy.emptySnapshot,
          // SAFETY: only `receive` writes a view key's snapshot.
          onSome: (json) => json as unknown as Alchemy.StoredViewSnapshot,
        });
      const read = (key: string) => atomically(Effect.map(store.head(at(key)), snapshotOf));
      const list = (key: string, range: Alchemy.ListRange = {}) =>
        atomically(
          Effect.map(
            store.entries(at(key), range),
            // SAFETY: only `receive` writes a view key's entries.
            Array.map(({ value }) => value as unknown as Alchemy.ViewEntry),
          ),
        );
      const receive = Effect.fnUntraced(function* (
        key: string,
        deliveries: ReadonlyArray<Alchemy.Delivery>,
      ) {
        const address = at(key);
        const head = yield* store.open(address);
        const applied = yield* kit.apply(key, snapshotOf(head), deliveries);
        if (applied.changed) {
          yield* store.save({
            address,
            expected: head.revision,
            version: applied.snapshot.seq,
            snapshot: Option.some(stored(applied.snapshot)),
            entries: Array.map(applied.entries, (entry): Entry => ({
              seq: entry.seq,
              value: stored(entry),
            })),
          });
        }
        return yield* enqueue(applied.downstream, kit.deliver, backend.maxDepth);
      });
      return {
        receive: (key, deliveries) =>
          kit.observe(key, deliveries)(delivered(receive(key, deliveries))),
        read,
        changes: (key) => watched(read(key)),
        list,
        tail: (key, after) =>
          polled(
            after,
            (seq) => list(key, { after: seq }),
            ({ seq }) => seq,
          ),
      };
    });

  /** The sources `target` reads that already hold events it would never be given. */
  const missed = (sources: ReadonlyArray<string>) =>
    Effect.filter(
      sources,
      (source) =>
        Effect.zipWith(
          store.hasEntries(model, `aggregate/${source}`),
          store.hasEntries(model, `view/${source}`),
          (instances, keys) => instances || keys,
        ),
      { concurrency: 1 },
    );

  const start: NonNullable<Alchemy.ModelHost["start"]> = (targets, planOf) =>
    atomically(
      Effect.gen(function* () {
        const compacted = Array.findFirst(MutableHashMap.values(aggregates), ({ kit }) =>
          Array.isReadonlyArrayNonEmpty(kit.compactions),
        );
        if (Option.isSome(compacted)) {
          return yield* unhostable(
            `${compacted.value.kit.name} has a compaction, which is not supported yet`,
          );
        }
        const known = yield* store.consumers(model);
        yield* Effect.forEach(
          Array.difference(targets, known),
          (target) =>
            Effect.flatMap(
              missed(
                planOf(target)?.sources ?? Array.fromIterable(MutableHashMap.keys(aggregates)),
              ),
              Array.match({
                onEmpty: () => Effect.void,
                onNonEmpty: (sources) =>
                  unhostable(
                    `${target} is new, and ${Array.join(sources, " and ")} already recorded events; filling a view from history is not supported yet`,
                  ),
              }),
            ),
          { concurrency: 1, discard: true },
        );
        return yield* store.setConsumers(model, targets);
      }),
    );

  return {
    aggregate: hostAggregate,
    decision: hostDecision,
    view: hostView,
    policy: (_policy, kit) => Effect.succeed({ receive: kit.run }),
    projection: ({ projectionName }) =>
      unhostable(`${projectionName} is a projection, which is not supported yet`),
    stream: ({ streamName }) => unhostable(`${streamName} is a stream, which is not supported yet`),
    start,
  };
};
