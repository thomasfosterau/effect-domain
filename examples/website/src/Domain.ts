/**
 * The website's domain: works (articles, blog posts and notes), the people
 * who write them, the concepts they are about and the citations between
 * them. Every other module reads these declarations and adds none of its own
 * rules. A field's `dbColumn` names its PostgreSQL column; everything else
 * here imports only `effect` and effect-domain.
 */
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import {
  Aggregate,
  Correspondence,
  Decision,
  FieldRole,
  Ontology,
  Read,
  Relationship,
  Statement,
  Type,
} from "@thomasfosterau/effect-domain";
import { dbColumn } from "@thomasfosterau/effect-drizzle-ext/Annotation";
import * as Query from "@thomasfosterau/effect-ext/Query";

const schemaOrg = (term: string) => `https://schema.org/${term}`;
const skos = (term: string) => `http://www.w3.org/2004/02/skos/core#${term}`;

/** A required text column. */
const text = (column: string) => dbColumn(Schema.String, { column, pg: "text", notNull: true });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const Person = Type.make("Person", {
  fields: {
    name: text("name").pipe(Correspondence.annotate(Correspondence.equivalent(schemaOrg("name")))),
  },
  correspondences: [Correspondence.equivalent(schemaOrg("Person"))],
});

export const Concept = Type.make("Concept", {
  fields: {
    label: text("label").pipe(
      Correspondence.annotate(Correspondence.equivalent(skos("prefLabel"))),
    ),
  },
  correspondences: [Correspondence.equivalent(skos("Concept"))],
});

const Status = Schema.Literals(["draft", "published"]);

export const CreativeWork = Type.make("CreativeWork", {
  fields: {
    title: text("title").pipe(
      Correspondence.annotate(Correspondence.equivalent(schemaOrg("headline"))),
    ),
    body: text("body").pipe(Correspondence.annotate(Correspondence.equivalent(schemaOrg("text")))),
    status: FieldRole.managed(dbColumn(Status, { column: "status", pg: "text", notNull: true })),
    /** Milliseconds since the epoch. */
    publishedAt: FieldRole.managed(
      dbColumn(Schema.OptionFromNullOr(Schema.Finite), {
        column: "published_at",
        pg: "double",
        notNull: false,
      }),
    ),
    author: dbColumn(Relationship.one("Person", { inverse: "works" }), {
      column: "author",
      pg: "uuid",
      notNull: true,
    }).pipe(Correspondence.annotate(Correspondence.equivalent(schemaOrg("author")))),
    about: dbColumn(Relationship.many("Concept", { inverse: "works" }), {
      column: "about",
      pg: "textArray",
      notNull: true,
    }).pipe(Correspondence.annotate(Correspondence.equivalent(schemaOrg("about")))),
  },
  correspondences: [Correspondence.equivalent(schemaOrg("CreativeWork"))],
});

export const Article = Type.make("Article", {
  supertypes: [CreativeWork],
  correspondences: [Correspondence.equivalent(schemaOrg("Article"))],
});

export const BlogPosting = Type.make("BlogPosting", {
  supertypes: [Article],
  fields: { slug: FieldRole.writeOnce(text("slug")) },
  correspondences: [Correspondence.equivalent(schemaOrg("BlogPosting"))],
});

export const Note = Type.make("Note", {
  supertypes: [CreativeWork],
  correspondences: [Correspondence.narrower(schemaOrg("CreativeWork"))],
});

/** One work citing another, a type of its own so it can carry facts. */
export const Citation = Type.make("Citation", {
  fields: {
    citing: dbColumn(Relationship.one("CreativeWork", { inverse: "citations" }), {
      column: "citing",
      pg: "uuid",
      notNull: true,
    }),
    cited: dbColumn(Relationship.one("CreativeWork", { inverse: "citedBy" }), {
      column: "cited",
      pg: "uuid",
      notNull: true,
    }),
  },
  correspondences: [Statement.reifies(schemaOrg("citation"))],
});

export const ontology = Ontology.make([
  Person,
  Concept,
  CreativeWork,
  Article,
  BlogPosting,
  Note,
  Citation,
]);

const partition = Aggregate.partition(ontology, {
  roots: [Person, Concept, CreativeWork, Citation],
});

// ---------------------------------------------------------------------------
// Works
// ---------------------------------------------------------------------------

class Drafted extends Schema.TaggedClass<Drafted, { readonly brand: unique symbol }>()("Drafted", {
  type: Schema.String,
  title: Schema.String,
}) {}
class Published extends Schema.TaggedClass<Published, { readonly brand: unique symbol }>()(
  "Published",
  { type: Schema.String },
) {}
class Refined extends Schema.TaggedClass<Refined, { readonly brand: unique symbol }>()("Refined", {
  to: Schema.String,
}) {}

export class Draft extends Schema.TaggedClass<Draft, { readonly brand: unique symbol }>()("Draft", {
  type: Schema.Literals(["Article", "Note"]),
  title: Schema.String,
  body: Schema.String,
  author: Schema.String,
  about: Schema.Array(Schema.String),
}) {}
export class Edit extends Schema.TaggedClass<Edit, { readonly brand: unique symbol }>()("Edit", {
  title: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(Schema.String),
  about: Schema.optionalKey(Schema.Array(Schema.String)),
}) {}
export class Tag extends Schema.TaggedClass<Tag, { readonly brand: unique symbol }>()("Tag", {
  concept: Schema.String,
}) {}
export class Publish extends Schema.TaggedClass<Publish, { readonly brand: unique symbol }>()(
  "Publish",
  {},
) {}
export class RefineToBlogPosting extends Schema.TaggedClass<
  RefineToBlogPosting,
  { readonly brand: unique symbol }
>()("RefineToBlogPosting", { slug: Schema.String }) {}

/** A blog post is published only once it is about something. */
export class Untagged extends Schema.TaggedError<Untagged, { readonly brand: unique symbol }>()(
  "Untagged",
  { slug: Schema.String },
) {}

type AnyWork = Type.Instance<
  typeof CreativeWork | typeof Article | typeof BlogPosting | typeof Note
>;

/** Publishes any work: once, stamped with the time; again, nothing changes. */
const publish = (work: AnyWork) =>
  work.fields.status === "published"
    ? Effect.succeed(Decision.unchanged)
    : Effect.map(Clock.currentTimeMillis, (now) =>
        Decision.accept(Type.patch(work, { status: "published", publishedAt: Option.some(now) }), [
          new Published({ type: work.type }),
        ]),
      );

export const Works = Relationship.rejectOutOfRange(
  ontology,
  CreativeWork,
)(
  Aggregate.forRoot(CreativeWork, {
    partition,
    id: Schema.String,
    events: [Drafted, Published, Refined],
  })
    .creates(Draft, ({ type, ...given }) => {
      const fields = {
        title: given.title,
        body: given.body,
        author: given.author,
        about: given.about,
        status: "draft",
        publishedAt: Option.none(),
      } as const;
      return Effect.succeed(
        Decision.accept(type === "Note" ? Type.of(Note, fields) : Type.of(Article, fields), [
          new Drafted({ type, title: given.title }),
        ]),
      );
    })
    .handles(Edit, (work, changes) =>
      Effect.succeed(
        Decision.accept(
          Type.patch(work, Struct.pick(changes, ["title", "body", "author", "about"])),
          [],
        ),
      ),
    )
    .handles(Tag, (work, { concept }) =>
      Effect.succeed(
        Array.contains(work.fields.about, concept)
          ? Decision.unchanged
          : Decision.accept(Type.patch(work, { about: [...work.fields.about, concept] }), []),
      ),
    )
    .handles(Publish, publish)
    .on(BlogPosting)
    .handles(Publish, (post) =>
      Array.isReadonlyArrayEmpty(post.fields.about)
        ? Effect.fail(new Untagged({ slug: post.fields.slug }))
        : publish(post),
    )
    .on(Article)
    .handles(RefineToBlogPosting, (article, { slug }) =>
      Effect.map(Type.refine(article, BlogPosting, { slug }), (post) =>
        Decision.accept(post, [new Refined({ to: post.type })]),
      ),
    ),
);

// ---------------------------------------------------------------------------
// People, concepts and citations
// ---------------------------------------------------------------------------

export class AddPerson extends Schema.TaggedClass<AddPerson, { readonly brand: unique symbol }>()(
  "AddPerson",
  { name: Schema.String },
) {}
export class AddConcept extends Schema.TaggedClass<AddConcept, { readonly brand: unique symbol }>()(
  "AddConcept",
  { label: Schema.String },
) {}
export class Cite extends Schema.TaggedClass<Cite, { readonly brand: unique symbol }>()("Cite", {
  citing: Schema.String,
  cited: Schema.String,
}) {}

export const People = Aggregate.forRoot(Person, {
  partition,
  id: Schema.String,
  events: [],
}).creates(AddPerson, ({ name }) => Effect.succeed(Decision.accept(Type.of(Person, { name }), [])));

export const Concepts = Aggregate.forRoot(Concept, {
  partition,
  id: Schema.String,
  events: [],
}).creates(AddConcept, ({ label }) =>
  Effect.succeed(Decision.accept(Type.of(Concept, { label }), [])),
);

export const Citations = Relationship.rejectOutOfRange(
  ontology,
  Citation,
)(
  Aggregate.forRoot(Citation, {
    partition,
    id: Schema.String,
    events: [],
  }).creates(Cite, ({ cited, citing }) =>
    Effect.succeed(Decision.accept(Type.of(Citation, { citing, cited }), [])),
  ),
);

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Every published blog post. */
export const PublishedPosts = Read.make("PublishedPosts", { ontology, type: BlogPosting }).where(
  (_, post) => post.eq("status", "published"),
);

/** The notes about a concept. */
export const NotesAbout = Read.make("NotesAbout", {
  ontology,
  type: Note,
  parameters: { concept: Schema.String },
}).where(({ concept }) =>
  Query.exists("about", Query.fields<{ readonly id: string }>().eq("id", concept)),
);

/** The works that cite a work. */
export const Backlinks = Read.make("Backlinks", {
  ontology,
  type: CreativeWork,
  parameters: { work: Schema.String },
}).where(({ work }) =>
  Query.exists("citations", Query.fields<{ readonly cited: string }>().eq("cited", work)),
);

/** One unfiltered read per type, which the JSON:API resources are served from. */
export const all = {
  Person: Read.make("AllPeople", { ontology, type: Person }),
  Concept: Read.make("AllConcepts", { ontology, type: Concept }),
  CreativeWork: Read.make("AllWorks", { ontology, type: CreativeWork }),
  Article: Read.make("AllArticles", { ontology, type: Article }),
  BlogPosting: Read.make("AllBlogPostings", { ontology, type: BlogPosting }),
  Note: Read.make("AllNotes", { ontology, type: Note }),
  Citation: Read.make("AllCitations", { ontology, type: Citation }),
};
