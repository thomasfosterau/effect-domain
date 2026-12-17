/** Running a command against the ports: decide, save, record (`AGG-001`, `AGG-002`, `STAMP-001`, `TENANT-001`). */
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Archive from "../../Archive.ts";
import { CurrentActor } from "../../Audit.ts";
import * as Decision from "../../Decision.ts";
import {
  AggregateAlreadyExists,
  AggregateNotFound,
  CrossTenantAccess,
  InstanceArchived,
  type StoredStateInvalid,
  type TransientFailure,
  type VersionConflict,
} from "../../Errors.ts";
import { Outbox, type Event as OutboxEvent } from "../../Outbox.ts";
import type * as Repository from "../../Repository.ts";
import * as Stamp from "../../Stamp.ts";
import { CurrentTenant } from "../../Tenancy.ts";
import type { InTransaction } from "../../Transaction.ts";
import type {
  Aggregate,
  Commit,
  Concerns,
  Executed,
  MessageSchema,
  Tagged,
} from "../../Aggregate.ts";
import { dispatch } from "./definition.ts";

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
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    const stamped: Stamp.Commit = { ...commit, archiving: Archive.intentOf(command) };
    const context = { id, name: aggregate.name, encodedId };
    const crossTenant = new CrossTenantAccess({ aggregate: aggregate.name, id: encodedId });
    if (Option.isSome(aggregate.concerns) && Option.isSome(current)) {
      const concerns = aggregate.concerns.value;
      const tenant = concerns.tenantOf(current.value);
      if (Option.isSome(tenant) && !Option.contains(stamped.tenant, tenant.value)) {
        return yield* crossTenant;
      }
      if (concerns.isArchived(current.value) && stamped.archiving === "keep") {
        return yield* new InstanceArchived({
          aggregate: aggregate.name,
          id: encodedId,
          command: command._tag,
        });
      }
    }
    const decision = yield* dispatch(aggregate, command, current, context);
    if (Decision.isUnchanged(decision)) {
      return decision;
    }
    const state = yield* Option.match(aggregate.concerns, {
      onNone: () => Effect.succeed(decision.state),
      onSome: (concerns) =>
        Effect.fromOption(concerns.stamp(decision.state, current, stamped)).pipe(
          Effect.mapError(() => crossTenant),
        ),
    });
    return Decision.accept(state, decision.events);
  });

export const execute = <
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
  Executed<Id, State, Event>,
  | Rejection
  | AggregateNotFound
  | AggregateAlreadyExists
  | CrossTenantAccess
  | InstanceArchived
  | VersionConflict
  | StoredStateInvalid
  | TransientFailure,
  Repository.For<Name> | Outbox | InTransaction
> =>
  Effect.gen(function* () {
    const repository = yield* aggregate.Repository;
    const encodedId = yield* Schema.encodeEffect(aggregate.id)(id).pipe(Effect.orDie);
    const commit = yield* currentCommit;
    const current = yield* repository.load(id);
    const decision = yield* decide(
      aggregate,
      id,
      command,
      Option.map(current, (loaded) => loaded.state),
      commit,
    );
    if (Decision.isUnchanged(decision)) {
      // Only an update handler returns `Unchanged`, and it fails without an instance.
      const { state, version } = yield* Effect.fromOption(current).pipe(Effect.orDie);
      return { id, state, version, events: [] };
    }
    const { state } = decision;
    const version = yield* repository
      .save({
        id,
        expected: Option.map(current, (loaded) => loaded.version),
        state,
      })
      .pipe(
        Effect.catchTag("ConstraintViolated", (violation) =>
          Option.match(R.get(aggregate.constraints, violation.constraint), {
            onNone: () => Effect.die(violation),
            onSome: (reject) => Effect.fail(reject(violation, { id, state })),
          }),
        ),
      );
    if (Arr.isReadonlyArrayNonEmpty(decision.events)) {
      const outbox = yield* Outbox;
      const events = yield* encodeEvents(aggregate.events, decision.events);
      yield* outbox.record({ aggregate: aggregate.name, id: encodedId, version, events });
    }
    return { id, state, version, events: decision.events };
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

const encodeEvents = <Event extends Tagged>(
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
