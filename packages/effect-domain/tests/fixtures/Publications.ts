import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  Aggregate,
  Correspondence,
  Decision,
  Ontology,
  Trait,
  Type,
} from "@thomasfosterau/effect-domain";

export class Published extends Schema.TaggedClass<Published, { readonly brand: unique symbol }>()(
  "Published",
  {
    at: Schema.String,
  },
) {}
export class Publish extends Schema.TaggedClass<Publish, { readonly brand: unique symbol }>()(
  "Publish",
  { at: Schema.String },
) {}
export class Withdraw extends Schema.TaggedClass<Withdraw, { readonly brand: unique symbol }>()(
  "Withdraw",
  {},
) {}
export class Retitle extends Schema.TaggedClass<Retitle, { readonly brand: unique symbol }>()(
  "Retitle",
  { title: Schema.String },
) {}

const publishedAt = Schema.optionalKey(
  Schema.String.pipe(
    Correspondence.annotate(Correspondence.equivalent("http://purl.org/dc/terms/issued")),
  ),
);

/** A library's publication trait: a timestamp and the commands that set and clear it. */
export const Publication = Trait.make("Publication", {
  fields: { publishedAt },
  events: [Published],
})
  .handles(Publish, (instance, { at }) =>
    Effect.succeed(
      Decision.accept(Type.patch(instance, { publishedAt: at }), [new Published({ at })]),
    ),
  )
  .handles(Withdraw, (instance) => {
    const { publishedAt: _, ...rest } = instance.fields;
    return Effect.succeed(
      instance.fields.publishedAt === undefined
        ? Decision.unchanged
        : Decision.accept({ ...instance, fields: rest }),
    );
  });

export const Article = Type.make("Article", {
  fields: { title: Schema.String },
  traits: [Publication],
});
export const Album = Type.make("Album", {
  fields: { artist: Schema.String },
  traits: [Publication],
});
export const LiveAlbum = Type.make("LiveAlbum", {
  supertypes: [Album],
  fields: { venue: Schema.String },
});

const Library = Ontology.make([Article, Album, LiveAlbum]);
const partition = Aggregate.partition(Library, { roots: [Article, Album] });

export const Articles = Aggregate.forRoot(Article, {
  partition,
  id: Schema.String,
  events: [],
}).handles(Retitle, (article, { title }) =>
  Effect.succeed(Decision.accept(Type.patch(article, { title }))),
);

export class Pressed extends Schema.TaggedClass<Pressed, { readonly brand: unique symbol }>()(
  "Pressed",
  { at: Schema.String },
) {}

/** Albums publish through the trait; a live album is pressed instead, by its own handler. */
export const Albums = Aggregate.forRoot(Album, {
  partition,
  id: Schema.String,
  events: [Pressed],
})
  .on(LiveAlbum)
  .handles(Publish, (album, { at }) =>
    Effect.succeed(Decision.accept(Type.patch(album, { publishedAt: at }), [new Pressed({ at })])),
  );
