/**
 * The suites' aggregates: a counter on its own columns, whose table's CHECK
 * keeps the count from going below zero, and a note stored as JSON.
 */
import { Aggregate, Decision } from "@thomasfosterau/effect-domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

class Opened extends Schema.TaggedClass<Opened, { readonly brand: unique symbol }>()("Opened", {
  title: Schema.String,
}) {}
class Incremented extends Schema.TaggedClass<Incremented, { readonly brand: unique symbol }>()(
  "Incremented",
  { by: Schema.Int },
) {}
export class Open extends Schema.TaggedClass<Open, { readonly brand: unique symbol }>()("Open", {
  title: Schema.String,
}) {}
export class Increment extends Schema.TaggedClass<Increment, { readonly brand: unique symbol }>()(
  "Increment",
  { by: Schema.Int },
) {}
export class Negative extends Schema.TaggedError<Negative, { readonly brand: unique symbol }>()(
  "Negative",
  { count: Schema.Int },
) {}

export const Counter = Aggregate.make("Counter", {
  id: Schema.String,
  state: Schema.Struct({ title: Schema.String, count: Schema.Int }),
  events: [Opened, Incremented],
})
  .creates(Open, ({ title }) =>
    Effect.succeed(Decision.accept({ title, count: 0 }, [new Opened({ title })])),
  )
  .handles(Increment, (state, { by }) =>
    Effect.succeed(
      Decision.accept({ ...state, count: state.count + by }, [new Incremented({ by })]),
    ),
  )
  .onConstraint(
    "counters_count_nonnegative",
    (_violation, { state }) => new Negative({ count: state.count }),
  );

/** The counter's table, with its columns beside `id` and `version`. */
export const counterTable = {
  table: "counters",
  columns: Schema.Struct({ title: Schema.String, count: Schema.Int }),
};

class Written extends Schema.TaggedClass<Written, { readonly brand: unique symbol }>()("Written", {
  tags: Schema.Array(Schema.String),
}) {}
export class Write extends Schema.TaggedClass<Write, { readonly brand: unique symbol }>()("Write", {
  tags: Schema.Array(Schema.String),
  at: Schema.BigInt,
}) {}

export class Retag extends Schema.TaggedClass<Retag, { readonly brand: unique symbol }>()("Retag", {
  tags: Schema.Array(Schema.String),
}) {}

const NoteState = Schema.Struct({ tags: Schema.Array(Schema.String), at: Schema.BigInt });

/** A note stored before `at` was added, upgraded on load with `at` of `0n`. */
const NoteV1 = Schema.Struct({ tags: Schema.Array(Schema.String) }).pipe(
  Schema.decodeTo(
    NoteState,
    SchemaTransformation.transform({
      decode: ({ tags }) => ({ tags, at: 0n }),
      encode: ({ tags }) => ({ tags }),
    }),
  ),
);

/** A state with a bigint, which only the JSON codec can store as JSON, and an upgrade from v1. */
export const Note = Aggregate.make("Note", {
  id: Schema.String,
  state: NoteState,
  stored: Schema.Union([NoteState, NoteV1]),
  events: [Written],
})
  .creates(Write, ({ tags, at }) =>
    Effect.succeed(Decision.accept({ tags, at }, [new Written({ tags })])),
  )
  .handles(Retag, (state, { tags }) =>
    Effect.succeed(Decision.accept({ ...state, tags }, [new Written({ tags })])),
  );
