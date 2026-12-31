/** Running a command against the ports: decide, save, record (`AGG-001`, `AGG-002`, `STAMP-001`, `TENANT-001`). */
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Archive from "../../Archive.ts";
import { CurrentActor } from "../../Audit.ts";
import * as Decision from "../../Decision.ts";
import {
  AggregateAlreadyExists,
  AggregateNotFound,
  CrossTenantAccess,
  InstanceArchived,
  StaleVersion,
  type StoredStateInvalid,
  type TransientFailure,
  type VersionConflict,
  VersionNotFound,
} from "../../Errors.ts";
import * as History from "../../History.ts";
import { Outbox, type Event as OutboxEvent } from "../../Outbox.ts";
import type * as Repository from "../../Repository.ts";
import * as Stamp from "../../Stamp.ts";
import { CurrentTenant } from "../../Tenancy.ts";
import type { InTransaction } from "../../Transaction.ts";
import type {
  Aggregate,
  Commit,
  Concerns,
  Receipt,
  MessageSchema,
  Revert,
  Tagged,
} from "../../Aggregate.ts";
import { dispatch } from "./definition.ts";

/** The tag `InstanceArchived` names for a revert, which has no command. */
export const REVERT = "Revert";

/** Who runs a decision: the instance's encoded id, the command's tag and the commit. */
interface Attempt {
  readonly encodedId: string;
  readonly command: string;
  readonly commit: Stamp.Commit;
}

/** Run `choose` behind the tenant and archive checks, and stamp the state it accepts. */
const settle = Effect.fnUntraced(function* <State, Event, E>(
  aggregate: { readonly name: string; readonly concerns: Option.Option<Concerns<State>> },
  current: Option.Option<State>,
  { encodedId, command, commit }: Attempt,
  choose: Effect.Effect<Decision.Decision<State, Event>, E>,
) {
  const crossTenant = new CrossTenantAccess({ aggregate: aggregate.name, id: encodedId });
  if (Option.isSome(aggregate.concerns) && Option.isSome(current)) {
    const concerns = aggregate.concerns.value;
    const tenant = concerns.tenantOf(current.value);
    if (Option.isSome(tenant) && !Option.contains(commit.tenant, tenant.value)) {
      return yield* crossTenant;
    }
    if (concerns.isArchived(current.value) && commit.archiving === "keep") {
      return yield* new InstanceArchived({ aggregate: aggregate.name, id: encodedId, command });
    }
  }
  const decision = yield* choose;
  if (Decision.isUnchanged(decision)) {
    return decision;
  }
  const state = yield* Option.match(aggregate.concerns, {
    onNone: () => Effect.succeed(decision.state),
    onSome: (concerns) =>
      Effect.fromOption(concerns.stamp(decision.state, current, commit)).pipe(
        Effect.mapError(() => crossTenant),
      ),
  });

  return Decision.accept(state, decision.events);
});

/** What `command` does to the archive stamp of an instance of `aggregate`. */
const intentOf = <State>(
  { concerns }: { readonly concerns: Option.Option<Concerns<State>> },
  command: Tagged,
): Stamp.Commit["archiving"] =>
  Option.match(
    Option.flatMap(concerns, ({ archiving }) => Option.fromUndefinedOr(archiving)),
    { onNone: () => Archive.intentOf(command), onSome: (archiving) => archiving(command) },
  );

export const decide = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
  current: Option.Option<State>,
  commit: Commit,
): Effect.Effect<
  Decision.Decision<State, Event>,
  Rejection | AggregateNotFound | AggregateAlreadyExists | CrossTenantAccess | InstanceArchived
> =>
  Effect.gen(function* () {
    const encodedId = yield* encodeId(aggregate, id);
    return yield* settle(
      aggregate,
      current,
      {
        encodedId,
        command: command._tag,
        commit: { ...commit, archiving: intentOf(aggregate, command) },
      },
      dispatch(aggregate, command, current, { id, name: aggregate.name, encodedId }),
    );
  });

export const encodeId = <Id>(aggregate: { readonly id: Schema.Codec<Id, string> }, id: Id) =>
  Effect.orDie(Schema.encodeEffect(aggregate.id)(id));

/** Fails `StaleVersion` when the instance is not at the version the caller saw (`HISTORY-002`). */
export const checkExpected = (
  aggregate: string,
  id: string,
  current: Option.Option<Repository.Loaded<unknown>>,
  expected: Repository.Version,
): Effect.Effect<void, StaleVersion> =>
  Option.match(current, {
    onNone: () => Effect.void,
    onSome: ({ version }) =>
      version === expected
        ? Effect.void
        : Effect.fail(new StaleVersion({ aggregate, id, expected, actual: version })),
  });

export const actionOf = (creating: boolean, archiving: Stamp.Commit["archiving"]): History.Action =>
  creating ? "create" : archiving === "keep" ? "update" : archiving;

/** Save what was accepted at the version it was decided on, and record its events. */
const commitDecision = Effect.fnUntraced(function* <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  current: Option.Option<Repository.Loaded<State>>,
  commit: Stamp.Commit,
  decision: Decision.Decision<State, Event>,
) {
  if (Decision.isUnchanged(decision)) {
    // Only an existing instance can be left unchanged.
    const { state, version } = yield* Effect.fromOption(current).pipe(Effect.orDie);
    return { id, state, version, events: Array.empty<Event>() };
  }
  const { state } = decision;
  const repository = yield* aggregate.Repository;
  const details = yield* Effect.serviceOption(History.CurrentDetails);
  const version = yield* repository
    .save({
      id,
      expected: Option.map(current, (loaded) => loaded.version),
      state,
      change: {
        action: actionOf(Option.isNone(current), commit.archiving),
        at: commit.at,
        actor: commit.actor,
        details: Option.getOrElse(details, () => History.noDetails),
      },
    })
    .pipe(
      Effect.catchTag("ConstraintViolated", (violation) =>
        Option.match(Record.get(aggregate.constraints, violation.constraint), {
          onNone: () => Effect.die(violation),
          onSome: (reject) => Effect.fail(reject(violation, { id, state })),
        }),
      ),
    );
  if (Array.isReadonlyArrayNonEmpty(decision.events)) {
    const outbox = yield* Outbox;
    const events = yield* encodeEvents(aggregate.events, decision.events);
    const encodedId = yield* encodeId(aggregate, id);
    yield* outbox.record({ aggregate: aggregate.name, id: encodedId, version, events });
  }

  return { id, state, version, events: decision.events };
});

/** The failures of any command, whichever instance it reaches. */
type Failure<Rejection> =
  | Rejection
  | AggregateNotFound
  | AggregateAlreadyExists
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure;

export function send<
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
  options: { readonly expected: Repository.Version },
): Effect.Effect<
  Receipt<Id, State, Event>,
  Failure<Rejection> | StaleVersion,
  Repository.For<Name> | Outbox | InTransaction
>;
// Last, so that `ReturnType<typeof send>` is the form without `StaleVersion`.
export function send<
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
): Effect.Effect<
  Receipt<Id, State, Event>,
  Failure<Rejection>,
  Repository.For<Name> | Outbox | InTransaction
>;
export function send<
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  command: Command,
  options?: { readonly expected: Repository.Version },
): Effect.Effect<
  Receipt<Id, State, Event>,
  Failure<Rejection> | StaleVersion,
  Repository.For<Name> | Outbox | InTransaction
> {
  return Effect.gen(function* () {
    const repository = yield* aggregate.Repository;
    const commit = yield* currentCommit;
    const current = yield* repository.load(id);
    if (options !== undefined) {
      const encodedId = yield* encodeId(aggregate, id);
      yield* checkExpected(aggregate.name, encodedId, current, options.expected);
    }
    const decision = yield* decide(
      aggregate,
      id,
      command,
      Option.map(current, (loaded) => loaded.state),
      commit,
    );
    const stamped = { ...commit, archiving: intentOf(aggregate, command) };
    return yield* commitDecision(aggregate, id, current, stamped, decision);
  });
}

export const revert = <
  Name extends string,
  Id,
  State,
  Event extends Tagged,
  Command extends Tagged,
  Rejection,
  Rejects,
>(
  aggregate: Aggregate<Name, Id, State, Event, Command, Rejection>,
  id: Id,
  options: Revert<Id, State, Event, Rejects>,
): Effect.Effect<
  Receipt<Id, State, Event>,
  | Rejection
  | Rejects
  | AggregateNotFound
  | VersionNotFound
  | StaleVersion
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure,
  Repository.For<Name> | History.For<Name> | Outbox | InTransaction
> =>
  Effect.gen(function* () {
    const repository = yield* aggregate.Repository;
    const history = yield* aggregate.History;
    const encodedId = yield* encodeId(aggregate, id);
    const commit: Stamp.Commit = { ...(yield* currentCommit), archiving: "keep" };
    // Read before the load, so that nothing is read between the load and the save (`AGG-001`).
    const past = yield* history.at(id, options.version);
    const current = yield* repository.load(id);
    if (Option.isNone(current)) {
      return yield* new AggregateNotFound({ aggregate: aggregate.name, id: encodedId });
    }
    if (options.expected !== undefined) {
      yield* checkExpected(aggregate.name, encodedId, current, options.expected);
    }
    const { state } = current.value;
    const decision = yield* settle(
      aggregate,
      Option.some(state),
      { encodedId, command: REVERT, commit },
      Effect.fromOption(past).pipe(
        Effect.mapError(
          () =>
            new VersionNotFound({
              aggregate: aggregate.name,
              id: encodedId,
              version: options.version,
            }),
        ),
        Effect.flatMap((version) => options.decide(state, version.state, { id })),
      ),
    );
    return yield* commitDecision(aggregate, id, current, commit, decision);
  });

export const currentCommit: Effect.Effect<Commit> = Effect.all(
  {
    at: DateTime.now,
    actor: Effect.map(
      Effect.serviceOption(CurrentActor),
      Option.map(({ id }) => id),
    ),
    tenant: Effect.map(
      Effect.serviceOption(CurrentTenant),
      Option.map(({ id }) => id),
    ),
  },
  { concurrency: 1 },
);

export const scopeLoaded = <Id, State>(
  aggregate: {
    readonly name: string;
    readonly id: Schema.Codec<Id, string>;
    readonly concerns: Option.Option<Concerns<State>>;
  },
  id: Id,
  loaded: Option.Option<Repository.Loaded<State>>,
): Effect.Effect<Option.Option<Repository.Loaded<State>>, CrossTenantAccess> =>
  Effect.gen(function* () {
    const stamped = Option.flatMap(
      Option.zipWith(aggregate.concerns, loaded, (concerns, { state }) => concerns.tenantOf(state)),
      (tenant) => tenant,
    );
    if (Option.isNone(stamped)) {
      return loaded;
    }
    const current = yield* Effect.serviceOption(CurrentTenant);
    if (Option.exists(current, ({ id: tenant }) => tenant === stamped.value)) {
      return loaded;
    }
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    return yield* new CrossTenantAccess({ aggregate: aggregate.name, id: encodedId });
  });

/** Each aggregate's event codec, built once per `events` list rather than per command. */
const eventEncoders = new WeakMap<
  ReadonlyArray<MessageSchema<Tagged>>,
  (event: Tagged) => Effect.Effect<unknown, Schema.SchemaError>
>();

const encoderFor = (schemas: ReadonlyArray<MessageSchema<Tagged>>) =>
  Option.getOrElse(Option.fromUndefinedOr(eventEncoders.get(schemas)), () => {
    const encode = Schema.encodeEffect(Schema.toCodecJson(Schema.Union(schemas)));
    eventEncoders.set(schemas, encode);
    return encode;
  });

export const encodeEvents = <Event extends Tagged>(
  schemas: ReadonlyArray<MessageSchema<Event>>,
  events: ReadonlyArray<Event>,
): Effect.Effect<ReadonlyArray<OutboxEvent>> => {
  const encode = encoderFor(schemas);
  return Effect.forEach(
    events,
    (event) =>
      encode(event).pipe(
        Effect.map((payload) => ({ _tag: event._tag, payload })),
        Effect.orDie,
      ),
    { concurrency: 1 },
  );
};
