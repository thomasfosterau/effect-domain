/**
 * The website's domain: works (articles, blog posts and notes), the people
 * who write them, the concepts they are about and the citations between
 * them. Every other module reads these declarations and adds none of its own
 * rules. A field's `dbColumn` names its PostgreSQL column; everything else
 * here imports only `effect` and effect-domain.
 */
import * as Domain from "@alchemy.run/domain";
import * as Array from "effect/Array";
import * as DateTime from "effect/DateTime";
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
import * as DomainErrors from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainOntology from "@thomasfosterau/effect-domain/DomainOntology";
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

const extent = DomainOntology.on("CreativeWork", { partition });
const {
  AggregateAlreadyExists,
  AggregateNotFound,
  CommandNotApplicable,
  InvalidRefinement,
  RelationshipOutOfRange,
} = DomainErrors;

const input = { id: Schema.String };
const drafted = {
  type: Schema.Literals(["Article", "Note"]),
  title: Schema.String,
  body: Schema.String,
  author: Schema.String,
  about: Schema.Array(Schema.String),
};
const edited = {
  title: Schema.optionalKey(Schema.String),
  body: Schema.optionalKey(Schema.String),
  author: Schema.optionalKey(Schema.String),
  about: Schema.optionalKey(Schema.Array(Schema.String)),
};

class Drafted extends Domain.Event("Drafted", drafted) {}
class Edited extends Domain.Event("Edited", edited) {}
class Published extends Domain.Event("Published", {}) {}
class Refined extends Domain.Event("Refined", { slug: Schema.String }) {}

/** A blog post is published only once it is about something. */
export class Untagged extends Domain.Rejection("Untagged", { slug: Schema.String }) {}

export class Draft extends Domain.Command("Draft", {
  input: { ...input, ...drafted },
  events: [Drafted],
  rejects: [AggregateAlreadyExists, RelationshipOutOfRange],
}) {}
export class Edit extends Domain.Command("Edit", {
  input: { ...input, ...edited },
  events: [Edited],
  rejects: [AggregateNotFound, RelationshipOutOfRange],
}) {}
export class Tag extends Domain.Command("Tag", {
  input: { ...input, concept: Schema.String },
  events: [Edited],
  rejects: [AggregateNotFound],
}) {}
export class Publish extends Domain.Command("Publish", {
  input,
  events: [Published],
  rejects: [AggregateNotFound, Untagged],
}) {}
export class RefineToBlogPosting extends Domain.Command("RefineToBlogPosting", {
  input: { ...input, slug: Schema.String },
  events: [Refined],
  rejects: [AggregateNotFound, CommandNotApplicable, InvalidRefinement],
}) {}

/** The fields an edit names, without the id or the tag that carries them. */
const changes = <C extends { readonly [K in keyof typeof edited]?: unknown }>(edit: C) =>
  Struct.pick(edit, ["title", "body", "author", "about"]);

/** The works, as Alchemy Domain declares an aggregate: its rules decide offline and on the server. */
export class WorkAggregate extends Domain.Aggregate("CreativeWork", {
  id: Schema.String,
  state: extent.state,
  initial: extent.initial,
  commands: [Draft, Edit, Tag, Publish, RefineToBlogPosting],
  keyOf: ({ id }) => id,
  decide: {
    Draft: extent.creates(({ type, title, body, author, about }) => [
      new Drafted({ type, title, body, author, about }),
    ]),
    Edit: extent.handles(["CreativeWork", "Article", "BlogPosting", "Note"], (_, edit) => [
      new Edited(changes(edit)),
    ]),
    Tag: extent.handles(
      ["CreativeWork", "Article", "BlogPosting", "Note"],
      ({ fields }, { concept }) =>
        Array.contains(fields.about, concept)
          ? []
          : [new Edited({ about: [...fields.about, concept] })],
    ),
    // Publishing again changes nothing. A blog post has a rule of its own.
    Publish: extent.handles(
      ["BlogPosting"],
      ({ fields }) =>
        Array.isReadonlyArrayEmpty(fields.about)
          ? new Untagged({ slug: fields.slug })
          : fields.status === "published"
            ? []
            : [new Published({})],
      extent.handles(["CreativeWork", "Article", "Note"], ({ fields }) =>
        fields.status === "published" ? [] : [new Published({})],
      ),
    ),
    RefineToBlogPosting: extent.handles(["Article", "BlogPosting"], (article, { slug }) =>
      Type.refine(article, BlogPosting, { slug }).pipe(Effect.as([new Refined({ slug })])),
    ),
  },
  evolve: {
    Drafted: extent.created(({ type, title, body, author, about }) => ({
      type,
      fields: { title, body, author, about, status: "draft", publishedAt: Option.none() },
    })),
    Edited: extent.evolved((work, edit) => Type.patch(work, changes(edit))),
    Published: extent.evolved((work, _, { at }) =>
      Type.patch(work, {
        status: "published",
        publishedAt: Option.some(DateTime.toEpochMillis(at)),
      }),
    ),
    Refined: extent.refined(["Article"], "BlogPosting", (_, { slug }) => ({ slug })),
  },
}) {}

/** The works as the adapters take them: their types, their ids and which constraint is which rejection. */
export const Works = Relationship.rejectOutOfRange(
  ontology,
  CreativeWork,
)(DomainOntology.aggregate(WorkAggregate, { partition }));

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
