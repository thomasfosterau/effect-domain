import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Aggregate, Decision, Ontology, Type } from "@thomasfosterau/effect-domain";

/** Above both roots, so in no aggregate. */
export const Thing = Type.make("Thing", { fields: { label: Schema.optionalKey(Schema.String) } });
export const Work = Type.make("Work", { supertypes: [Thing], fields: { title: Schema.String } });
export const Book = Type.make("Book", { supertypes: [Work], fields: { isbn: Schema.String } });
export const Novel = Type.make("Novel", { supertypes: [Book], fields: { genre: Schema.String } });
export const Recording = Type.make("Recording", {
  supertypes: [Work],
  fields: { minutes: Schema.Int },
});
/** A diamond inside one aggregate. */
export const Audiobook = Type.make("Audiobook", { supertypes: [Book, Recording] });
export const Event = Type.make("Event", {
  supertypes: [Thing],
  fields: { startsAt: Schema.String },
});
/** Reaches both roots; assigned to `Event`. */
export const Seminar = Type.make("Seminar", {
  supertypes: [Event, Work],
  fields: { speaker: Schema.String },
});
/** Below `Seminar`, so it follows `Seminar`'s assignment. */
export const Webinar = Type.make("Webinar", {
  supertypes: [Seminar],
  fields: { url: Schema.String },
});

export const Catalogue = Ontology.make([
  Thing,
  Work,
  Book,
  Novel,
  Recording,
  Audiobook,
  Event,
  Seminar,
  Webinar,
]);

export const partition = Aggregate.partition(Catalogue, {
  roots: [Work, Event],
  assign: { Seminar: Event },
});

class Created extends Schema.TaggedClass<Created, { readonly brand: unique symbol }>()("Created", {
  type: Schema.String,
}) {}
class Retitled extends Schema.TaggedClass<Retitled, { readonly brand: unique symbol }>()(
  "Retitled",
  { title: Schema.String },
) {}
export class Described extends Schema.TaggedClass<Described, { readonly brand: unique symbol }>()(
  "Described",
  { by: Schema.String },
) {}
class Refined extends Schema.TaggedClass<Refined, { readonly brand: unique symbol }>()("Refined", {
  to: Schema.String,
}) {}

export class CreateWork extends Schema.TaggedClass<CreateWork, { readonly brand: unique symbol }>()(
  "CreateWork",
  { title: Schema.String },
) {}
export class CreateNovel extends Schema.TaggedClass<
  CreateNovel,
  { readonly brand: unique symbol }
>()("CreateNovel", { title: Schema.String, isbn: Schema.String, genre: Schema.String }) {}
export class Retitle extends Schema.TaggedClass<Retitle, { readonly brand: unique symbol }>()(
  "Retitle",
  { title: Schema.String },
) {}
export class Describe extends Schema.TaggedClass<Describe, { readonly brand: unique symbol }>()(
  "Describe",
  {},
) {}
export class Reissue extends Schema.TaggedClass<Reissue, { readonly brand: unique symbol }>()(
  "Reissue",
  { isbn: Schema.String },
) {}
export class BecomeBook extends Schema.TaggedClass<BecomeBook, { readonly brand: unique symbol }>()(
  "BecomeBook",
  { isbn: Schema.String },
) {}

const describedBy =
  (by: string) =>
  <S>(state: S) =>
    Effect.succeed(Decision.accept(state, [new Described({ by })]));

export const Works = Aggregate.forRoot(Work, {
  partition,
  id: Schema.String,
  events: [Created, Retitled, Described, Refined],
})
  .creates(CreateWork, ({ title }) =>
    Effect.succeed(Decision.accept(Type.of(Work, { title }), [new Created({ type: "Work" })])),
  )
  .creates(CreateNovel, ({ title, isbn, genre }) =>
    Effect.succeed(
      Decision.accept(Type.of(Novel, { title, isbn, genre }), [new Created({ type: "Novel" })]),
    ),
  )
  .handles(Retitle, (work, { title }) =>
    Effect.succeed(Decision.accept(Type.patch(work, { title }), [new Retitled({ title })])),
  )
  .handles(Describe, describedBy("Work"))
  // Registered before `Book`'s, yet an `Audiobook` takes `Book`'s: its first supertype.
  .on(Recording)
  .handles(Describe, describedBy("Recording"))
  .on(Book)
  .handles(Describe, describedBy("Book"))
  .on(Book)
  .handles(Reissue, (book, { isbn }) =>
    Effect.succeed(Decision.accept(Type.patch(book, { isbn }), [])),
  )
  .handles(BecomeBook, (work, { isbn }) =>
    Effect.map(Type.refine(work, Book, { isbn }), (book) =>
      Decision.accept(book, [new Refined({ to: book.type })]),
    ),
  );

export const Events = Aggregate.forRoot(Event, {
  partition,
  id: Schema.String,
  events: [Described],
})
  .handles(Describe, describedBy("Event"))
  .on(Seminar)
  .handles(Describe, describedBy("Seminar"));
