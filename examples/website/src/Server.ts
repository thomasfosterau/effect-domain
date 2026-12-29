/**
 * The JSON:API served over effect-domain: reads through each type's `Read`,
 * writes and actions as commands in a `Transaction`. It names only the ports,
 * so any adapter's layers fill it.
 */
import { Aggregate, Errors, Transaction } from "@thomasfosterau/effect-domain";
import {
  ApiError,
  Handlers,
  Middleware,
  Registry,
  ResourceService,
} from "@thomasfosterau/effect-jsonapi";
import { Commands, Service } from "@thomasfosterau/effect-jsonapi-domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { SecureRandom } from "effect/crypto/SecureRandom";
import { HttpApiBuilder, type HttpApi } from "effect/http-api";
import {
  AnyWork,
  Api,
  ArticleResource,
  BlogPostingResource,
  CitationResource,
  ConceptResource,
  middleware,
  NoteResource,
  PersonResource,
  WorkResource,
} from "./Api.ts";
import {
  AddConcept,
  AddPerson,
  all,
  Article,
  BlogPosting,
  Citation,
  Citations,
  Cite,
  Concept,
  Concepts,
  Draft,
  Edit,
  Note,
  People,
  Person,
  Publish,
  RefineToBlogPosting,
  Tag,
  Untagged,
  Works,
} from "./Domain.ts";

const catalog = Service.make({
  reads: [
    all.Person,
    all.Concept,
    all.CreativeWork,
    all.Article,
    all.BlogPosting,
    all.Note,
    all.Citation,
  ],
  resources: [
    AnyWork,
    WorkResource,
    ArticleResource,
    BlogPostingResource,
    NoteResource,
    PersonResource,
    ConceptResource,
    CitationResource,
  ],
  notFound: (id) => new ApiError.NotFound({ detail: `nothing has the id ${id}` }),
});
const include = { include: catalog.include };

/** Ids sort by creation, and PostgreSQL's chain keys instances by UUID. */
const id = () => SecureRandom.use((random) => random.uuidV7());

type Rejection = Aggregate.RejectionOf<typeof Works>;

const rejected = (rejection: Rejection) =>
  new ApiError.UnprocessableEntity({
    detail: Schema.is(Untagged)(rejection)
      ? `${rejection.slug} is about nothing yet; tag it before publishing`
      : rejection._tag,
  });

const edit = (_id: string, changes: Commands.Fields<typeof Article>) =>
  new Edit(Struct.pick(changes, ["title", "body", "author", "about"]));

const draft = (type: "Article" | "Note") => (fields: Commands.Fields<typeof Article>) =>
  new Draft({
    type,
    title: fields.title ?? "",
    body: fields.body ?? "",
    author: fields.author ?? "",
    about: fields.about ?? [],
  });

const articleService = Commands.service(catalog, ArticleResource, {
  type: Article,
  aggregate: Works,
  create: { id, command: draft("Article") },
  update: edit,
  rejection: rejected,
});
const noteService = Commands.service(catalog, NoteResource, {
  type: Note,
  aggregate: Works,
  create: { id, command: draft("Note") },
  update: edit,
  rejection: rejected,
});
const blogPostingService = Commands.service(catalog, BlogPostingResource, {
  type: BlogPosting,
  aggregate: Works,
  update: edit,
  rejection: rejected,
});
const personService = Commands.service(catalog, PersonResource, {
  type: Person,
  aggregate: People,
  create: { id, command: ({ name }) => new AddPerson({ name: name ?? "" }) },
});
const conceptService = Commands.service(catalog, ConceptResource, {
  type: Concept,
  aggregate: Concepts,
  create: { id, command: ({ label }) => new AddConcept({ label: label ?? "" }) },
});
const citationService = Commands.service(catalog, CitationResource, {
  type: Citation,
  aggregate: Citations,
  create: {
    id,
    command: ({ cited, citing }) => new Cite({ citing: citing ?? "", cited: cited ?? "" }),
  },
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const isRejection = Schema.is(Schema.Union([Untagged, Errors.InvalidRefinement]));

/** An action on a work: one command in its own transaction, its failures as the CRUD writes answer them. */
const act = (workId: string, command: Aggregate.CommandOf<typeof Works>) =>
  Transaction.atomically(Aggregate.execute(Works, workId, command)).pipe(
    Effect.catchTag("StoredStateInvalid", Effect.die),
    Effect.mapError((failure) =>
      isRejection(failure)
        ? rejected(failure)
        : Commands.fromKernel(failure, workId, catalog.notFound),
    ),
  );

/** `act`, answered with the work as `resource`'s document. */
const acting = <
  Res extends typeof ArticleResource | typeof BlogPostingResource | typeof NoteResource,
>(
  resource: Res,
) => {
  const { find } = catalog.service(resource);
  return (workId: string, command: Aggregate.CommandOf<typeof Works>) =>
    Effect.andThen(
      act(workId, command),
      Effect.map(find(workId, {}), (work) => Handlers.data(work)),
    );
};
const onArticle = acting(ArticleResource);
const onBlogPosting = acting(BlogPostingResource);
const onNote = acting(NoteResource);

// ---------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------

type GroupsOf<A> = A extends HttpApi.HttpApi<string, infer Groups> ? Groups : never;

const writes = [
  ResourceService.writes(ArticleResource, articleService),
  ResourceService.writes(NoteResource, noteService),
] as const;

const GroupsLive = Layer.mergeAll(
  ResourceService.layer(Api, "works", WorkResource, catalog.service(AnyWork), {
    ...include,
    handlers: (handlers) => handlers.handle("get", catalog.polymorphic(AnyWork)),
  }),
  ResourceService.layer(Api, "articles", ArticleResource, articleService, {
    ...include,
    handlers: (handlers) =>
      handlers
        .handle("publish", ({ params }) => onArticle(params.id, new Publish()))
        .handle("tag", ({ params, payload }) => onArticle(params.id, new Tag(payload)))
        .handle("refine", ({ params, payload }) =>
          onBlogPosting(params.id, new RefineToBlogPosting(payload)),
        ),
  }),
  ResourceService.layer(Api, "blog-postings", BlogPostingResource, blogPostingService, {
    ...include,
    handlers: (handlers) =>
      handlers
        .handle("publish", ({ params }) => onBlogPosting(params.id, new Publish()))
        .handle("tag", ({ params, payload }) => onBlogPosting(params.id, new Tag(payload))),
  }),
  ResourceService.layer(Api, "notes", NoteResource, noteService, {
    ...include,
    handlers: (handlers) =>
      handlers
        .handle("publish", ({ params }) => onNote(params.id, new Publish()))
        .handle("tag", ({ params, payload }) => onNote(params.id, new Tag(payload))),
  }),
  ResourceService.layer(Api, "people", PersonResource, personService, include),
  ResourceService.layer(Api, "concepts", ConceptResource, conceptService, include),
  ResourceService.layer(Api, "citations", CitationResource, citationService, include),
  // `transaction`'s error and requirement are not inferred from a generic
  // function, so the call names them.
  ResourceService.operationsLayer<
    "website",
    GroupsOf<typeof Api>,
    "operations",
    typeof writes,
    typeof catalog.include,
    never,
    ApiError.ServiceUnavailable,
    Transaction.Transaction
  >(Api, "operations", writes, { ...include, transaction: Commands.atomically }),
);

/** The api's routes, over effect-domain's ports. */
export const ApiLive = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(GroupsLive),
  Layer.provide(Middleware.layerWith(middleware)),
  Layer.provide(Registry.layerPlatform),
);
