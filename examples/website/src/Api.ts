/**
 * The website's JSON:API: a resource per type, the works a family whose
 * address redirects to the member's (ADR-0004), CRUD where a command backs
 * it, and an action for each command that isn't an edit.
 */
import {
  Annotations,
  ApiError,
  Atomic,
  Endpoint,
  Group,
  Query,
  type JsonApiConfig,
} from "@thomasfosterau/effect-jsonapi";
import { Encoding } from "@thomasfosterau/effect-jsonapi-domain";
import * as Schema from "effect/Schema";
import { HttpApi } from "effect/http-api";
import {
  Article,
  BlogPosting,
  Citation,
  Concept,
  CreativeWork,
  Note,
  ontology,
  Person,
} from "./Domain.ts";

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

type WorkLinks = {
  readonly author: Encoding.One<PersonResource>;
  readonly about: Encoding.Many<ConceptResource>;
  readonly citations: Encoding.Related<CitationResource>;
  readonly citedBy: Encoding.Related<CitationResource>;
};
interface PersonResource extends Encoding.ResourceOf<
  typeof Person,
  "people",
  { readonly works: Encoding.Related<AnyWork> }
> {}
interface ConceptResource extends Encoding.ResourceOf<
  typeof Concept,
  "concepts",
  { readonly works: Encoding.Related<AnyWork> }
> {}
interface WorkResource extends Encoding.ResourceOf<typeof CreativeWork, "works", WorkLinks> {}
interface ArticleResource extends Encoding.ResourceOf<typeof Article, "articles", WorkLinks> {}
interface BlogPostingResource extends Encoding.ResourceOf<
  typeof BlogPosting,
  "blog-postings",
  WorkLinks
> {}
interface NoteResource extends Encoding.ResourceOf<typeof Note, "notes", WorkLinks> {}
interface CitationResource extends Encoding.ResourceOf<
  typeof Citation,
  "citations",
  { readonly citing: Encoding.One<AnyWork>; readonly cited: Encoding.One<AnyWork> }
> {}
export type AnyWork = Encoding.FamilyOf<
  WorkResource,
  readonly [WorkResource, ArticleResource, BlogPostingResource, NoteResource]
>;

const workLinks = {
  relationships: { author: () => PersonResource, about: () => ConceptResource },
  inverses: { citations: () => CitationResource, citedBy: () => CitationResource },
};

export const PersonResource: PersonResource = Encoding.resource(ontology, Person, {
  type: "people",
  inverses: { works: () => AnyWork },
});
export const ConceptResource: ConceptResource = Encoding.resource(ontology, Concept, {
  type: "concepts",
  inverses: { works: () => AnyWork },
});
export const WorkResource: WorkResource = Encoding.resource(ontology, CreativeWork, {
  type: "works",
  ...workLinks,
});
export const ArticleResource: ArticleResource = Encoding.resource(ontology, Article, {
  type: "articles",
  ...workLinks,
});
export const BlogPostingResource: BlogPostingResource = Encoding.resource(ontology, BlogPosting, {
  type: "blog-postings",
  ...workLinks,
});
export const NoteResource: NoteResource = Encoding.resource(ontology, Note, {
  type: "notes",
  ...workLinks,
});
export const CitationResource: CitationResource = Encoding.resource(ontology, Citation, {
  type: "citations",
  relationships: { citing: () => AnyWork, cited: () => AnyWork },
});
export const AnyWork: AnyWork = Encoding.family(ontology, CreativeWork, [
  WorkResource,
  ArticleResource,
  BlogPostingResource,
  NoteResource,
]);

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

const list = { filter: true, sort: true, include: true, page: Query.Page.Offset } as const;
const get = { include: true, errors: [ApiError.NotFound] } as const;
const errors = [
  ApiError.NotFound,
  ApiError.DuplicateId,
  ApiError.Conflict,
  ApiError.UnprocessableEntity,
  ApiError.ServiceUnavailable,
] as const;

/** The `Tag` command's payload. */
const TagPayload = Schema.Struct({ concept: Schema.String });
/** The `RefineToBlogPosting` command's payload. */
const RefinePayload = Schema.Struct({ slug: Schema.String });

const articles = Group.make(
  ArticleResource,
  Endpoint.get(ArticleResource, get),
  Endpoint.list(ArticleResource, list),
  Endpoint.create(ArticleResource, { errors }),
  Endpoint.update(ArticleResource, { errors }),
  Endpoint.action(ArticleResource, "publish", { errors }),
  Endpoint.action(ArticleResource, "tag", { payload: TagPayload, errors }),
  Endpoint.action(ArticleResource, "refine", {
    payload: RefinePayload,
    success: BlogPostingResource.document(),
    errors,
  }),
);

const notes = Group.make(
  NoteResource,
  Endpoint.get(NoteResource, get),
  Endpoint.list(NoteResource, list),
  Endpoint.create(NoteResource, { errors }),
  Endpoint.update(NoteResource, { errors }),
  Endpoint.action(NoteResource, "publish", { errors }),
  Endpoint.action(NoteResource, "tag", { payload: TagPayload, errors }),
);

export const Api = HttpApi.make("website")
  .add(
    Group.make(
      AnyWork,
      Endpoint.polymorphic(AnyWork, { errors: [ApiError.NotFound] }),
      Endpoint.collection(AnyWork.members, {
        identifier: "list",
        path: "/works",
        sort: true,
        include: true,
        page: Query.Page.Offset,
      }).annotate(Annotations.Operation, { _tag: "list", type: "works" }),
    ),
  )
  .add(articles)
  .add(
    Group.make(
      BlogPostingResource,
      Endpoint.get(BlogPostingResource, get),
      Endpoint.list(BlogPostingResource, list),
      Endpoint.update(BlogPostingResource, { errors }),
      Endpoint.action(BlogPostingResource, "publish", { errors }),
      Endpoint.action(BlogPostingResource, "tag", { payload: TagPayload, errors }),
    ),
  )
  .add(notes)
  .add(
    Group.make(
      PersonResource,
      Endpoint.get(PersonResource, get),
      Endpoint.create(PersonResource, { errors }),
      Endpoint.related(PersonResource, "works", { errors: [ApiError.NotFound], ...list }),
    ),
  )
  .add(
    Group.make(
      ConceptResource,
      Endpoint.get(ConceptResource, get),
      Endpoint.create(ConceptResource, { errors }),
      Endpoint.related(ConceptResource, "works", { errors: [ApiError.NotFound], ...list }),
    ),
  )
  .add(
    Group.make(
      CitationResource,
      Endpoint.get(CitationResource, get),
      Endpoint.create(CitationResource, { errors }),
    ),
  )
  .add(Group.operations([articles, notes]));

/** What the server's middleware enables: atomic requests, and an `ETag` from each document's digest. */
export const middleware = {
  extensions: [Atomic.EXTENSION_URI],
  conditionalRequests: { validators: "weak-body", cacheControl: "no-cache" },
} as const satisfies Partial<JsonApiConfig.Policy>;
