/**
 * Checks the invariants and transitions a hosted model declares before what a
 * command decided is saved (`RULE-001`). Alchemy proves them in tests and never
 * runs them on a command.
 */
import type * as AlchemyAggregate from "@alchemy.run/domain/Aggregate";
import type * as AlchemyDecision from "@alchemy.run/domain/Decision";
import type { AggregateKit, Json } from "@alchemy.run/domain/Platform";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { RuleBroken } from "../../Errors.ts";

/** Decodes a value Alchemy encoded with `schema`; one that doesn't decode is a defect. */
export const decodeJson = (schema: Schema.Top) => {
  // SAFETY: Alchemy refuses to build a model whose schemas need services or have no JSON form.
  const decode = Schema.decodeUnknownEffect(
    Schema.toCodecJson(schema) as unknown as Schema.Codec<unknown, Schema.Json>,
  );
  return (json: Json): Effect.Effect<unknown> => Effect.orDie(decode(json));
};

/** Encodes a value as {@link decodeJson} reads it. */
export const encodeJson = (schema: Schema.Top) => {
  // SAFETY: as in `decodeJson`.
  const encode = Schema.encodeUnknownEffect(
    Schema.toCodecJson(schema) as unknown as Schema.Codec<unknown, Schema.Json>,
  );
  return (value: unknown): Effect.Effect<Schema.Json> => Effect.orDie(encode(value));
};

/** A command as a rule sees it: its class, and its encoded value. */
export interface Sent {
  readonly class: Schema.Top;
  readonly value: Json;
}

/** One instance before and after what a command recorded on it, all encoded. */
export interface Step {
  readonly stream: string;
  readonly before: Json;
  readonly after: Json;
  readonly events: ReadonlyArray<Json>;
}

/** The transitions an aggregate or a decision declares, by name. */
type Rules = NonNullable<AlchemyAggregate.Any["definition"]["transitions"]>;

/** Dies with the first of `rules` that does not hold for `step`. */
const keep = (
  rules: Rules,
  step: unknown,
  broken: { readonly declaredBy: string; readonly streams: ReadonlyArray<string> },
): Effect.Effect<void> =>
  Effect.forEach(
    Record.toEntries(rules),
    ([rule, holds]) => {
      // SAFETY: Alchemy types each rule to take this step, and to return a boolean or an
      // Effect of one that reads only what the command's middleware provides, which its
      // sender has in context here.
      const held = (holds as (step: unknown) => boolean | Effect.Effect<boolean>)(step);
      return Effect.flatMap(Effect.isEffect(held) ? held : Effect.succeed(held), (ok) =>
        ok ? Effect.void : Effect.die(new RuleBroken({ ...broken, kind: "transition", rule })),
      );
    },
    { concurrency: 1, discard: true },
  );

const eventOf = Schema.decodeUnknownEffect(Schema.Struct({ _tag: Schema.String }));

/** The tag of an event Alchemy encoded. */
export const tagOf = (event: Json): Effect.Effect<string> =>
  Effect.map(Effect.orDie(eventOf(event)), ({ _tag }) => _tag);

/** How to decode each of `classes`, by tag. */
export const decodersOf = (classes: ReadonlyArray<Schema.Top & { readonly tag: string }>) =>
  Record.fromIterableWith(classes, (each) => [each.tag, decodeJson(each)]);

export const decodeEvents = (
  decoders: ReturnType<typeof decodersOf>,
  events: ReadonlyArray<Json>,
) =>
  Effect.forEach(
    events,
    (event) =>
      Effect.flatMap(tagOf(event), (tag) =>
        Option.match(Record.get(decoders, tag), {
          onNone: () => Effect.die(`${tag} is not an event of its aggregate`),
          onSome: (decode) => decode(event),
        }),
      ),
    { concurrency: 1 },
  );

/** Checks one step of an instance of `aggregate`: its invariants, then its transitions. */
export const aggregateRules = (aggregate: AlchemyAggregate.Any, kit: AggregateKit) => {
  const { definition, aggregateName } = aggregate;
  const transitions: Rules = definition.transitions ?? {};
  const decodeState = decodeJson(definition.state);
  const events = decodersOf(definition.events);
  return Effect.fnUntraced(function* (step: Step, command: Sent) {
    const broken = { declaredBy: aggregateName, streams: [step.stream] };
    const rule = Option.fromUndefinedOr(kit.broken(step.after));
    if (Option.isSome(rule)) {
      return yield* Effect.die(new RuleBroken({ ...broken, kind: "invariant", rule: rule.value }));
    }
    if (Record.isEmptyReadonlyRecord(transitions)) {
      return yield* Effect.void;
    }
    const decoded = {
      before: step.before === null ? definition.initial : yield* decodeState(step.before),
      after: yield* decodeState(step.after),
      command: yield* decodeJson(command.class)(command.value),
      events: yield* decodeEvents(events, step.events),
    };
    return yield* keep(transitions, decoded, broken);
  });
};

/** One instance a decision read, before and after what it recorded, encoded. */
interface ReadStep {
  readonly before: Json;
  readonly after: Json;
}

/** Checks a decision's own transitions against every instance it read. */
export const decisionRules = (decision: AlchemyDecision.Any) => {
  const { decisionName, definition, reads } = decision;
  const transitions: Rules = definition.transitions ?? {};
  const decodeCommand = decodeJson(decision.command);
  const events = decodersOf(decision.command.events);
  const states = Record.map(reads, ({ definition: { state, initial } }) => ({
    decode: decodeJson(state),
    initial,
  }));
  return Effect.fnUntraced(function* (
    command: Json,
    recorded: ReadonlyArray<Json>,
    steps: Record.ReadonlyRecord<string, ReadStep>,
  ) {
    if (Record.isEmptyReadonlyRecord(transitions)) {
      return yield* Effect.void;
    }
    const decoded = yield* decodeCommand(command);
    const ids: Record.ReadonlyRecord<string, string | ReadonlyArray<string>> =
      definition.keyOf(decoded);
    /** Every instance the command names, under its name in `reads`, on one side of the step. */
    const side = (of: keyof ReadStep) =>
      Effect.all(
        Record.map(states, ({ decode, initial }, name) => {
          const read = (id: string) =>
            Option.match(
              Option.flatMap(Record.get(steps, `${reads[name]?.aggregateName}/${id}`), (step) =>
                Option.fromNullishOr(step[of]),
              ),
              { onNone: () => Effect.succeed(initial), onSome: decode },
            );
          const id = ids[name];
          return Schema.is(Schema.String)(id)
            ? read(id)
            : Effect.forEach(id ?? [], read, { concurrency: 1 });
        }),
        { concurrency: 1 },
      );
    return yield* keep(
      transitions,
      {
        before: yield* side("before"),
        after: yield* side("after"),
        command: decoded,
        events: yield* decodeEvents(events, recorded),
      },
      { declaredBy: decisionName, streams: Record.keys(steps) },
    );
  });
};
