/**
 * The JSON:API served over effect-domain: reads through each type's `Read`,
 * writes and actions as commands in a `Transaction`. It names only the ports,
 * so any adapter's layers fill it.
 */
import type * as Domain from "@alchemy.run/domain";
import type { Aggregate, Transaction } from "@thomasfosterau/effect-domain";
import * as DomainErrors from "@thomasfosterau/effect-domain/DomainErrors";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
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
  WorkAggregate,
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
const newId = () => SecureRandom.use((random) => random.uuidV7());

type Rejection = Aggregate.RejectionOf<typeof Works>;

const rejected = (rejection: Rejection) =>
  new ApiError.UnprocessableEntity({
    detail: Schema.is(Untagged)(rejection)
      ? `${rejection.slug} is about nothing yet; tag it before publishing`
      : rejection._tag,
  });

const edit = (id: string, changes: Commands.Fields<typeof Article>) =>
  new Edit({ id, ...Struct.pick(changes, ["title", "body", "author", "about"]) });

const draft = (type: "Article" | "Note") => (fields: Commands.Fields<typeof Article>, id: string) =>
  new Draft({
    id,
    type,
    title: fields.title ?? "",
    body: fields.body ?? "",
    author: fields.author ?? "",
    about: fields.about ?? [],
  });

const articleService = Commands.service(catalog, ArticleResource, {
  type: Article,
  aggregate: Works,
  client: WorkAggregate,
  create: { id: newId, command: draft("Article") },
  update: edit,
  rejection: rejected,
});
const noteService = Commands.service(catalog, NoteResource, {
  type: Note,
  aggregate: Works,
  client: WorkAggregate,
  create: { id: newId, command: draft("Note") },
  update: edit,
  rejection: rejected,
});
const blogPostingService = Commands.service(catalog, BlogPostingResource, {
  type: BlogPosting,
  aggregate: Works,
  client: WorkAggregate,
  update: edit,
  rejection: rejected,
});
const personService = Commands.service(catalog, PersonResource, {
  type: Person,
  aggregate: People,
  create: { id: newId, command: ({ name }) => new AddPerson({ name: name ?? "" }) },
});
const conceptService = Commands.service(catalog, ConceptResource, {
  type: Concept,
  aggregate: Concepts,
  create: { id: newId, command: ({ label }) => new AddConcept({ label: label ?? "" }) },
});
const citationService = Commands.service(catalog, CitationResource, {
  type: Citation,
  aggregate: Citations,
  create: {
    id: newId,
    command: ({ cited, citing }) => new Cite({ citing: citing ?? "", cited: cited ?? "" }),
  },
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const isRejection = Schema.is(Schema.Union([Untagged, DomainErrors.InvalidRefinement]));

type WorkCommand = Domain.Aggregate.CommandOf<typeof WorkAggregate>;

/** An action on a work: one command through the model's client, its failures as the CRUD writes answer them. */
const act = (command: WorkCommand) =>
  Effect.flatMap(WorkAggregate, (works) => works.send(command)).pipe(
    DomainPlatform.surfaceFailures,
    Effect.mapError((failure) =>
      isRejection(failure)
        ? rejected(failure)
        : Commands.fromKernel(failure, command.id, catalog.notFound),
    ),
  );

/** `act`, answered with the work as `resource`'s document. */
const acting = <
  Res extends typeof ArticleResource | typeof BlogPostingResource | typeof NoteResource,
>(
  resource: Res,
) => {
  const { find } = catalog.service(resource);
  return (command: WorkCommand) =>
    Effect.andThen(
      act(command),
      Effect.map(find(command.id, {}), (work) => Handlers.data(work)),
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
        .handle("publish", ({ params }) => onArticle(new Publish({ id: params.id })))
        .handle("tag", ({ params, payload }) => onArticle(new Tag({ ...payload, id: params.id })))
        .handle("refine", ({ params, payload }) =>
          onBlogPosting(new RefineToBlogPosting({ ...payload, id: params.id })),
        ),
  }),
  ResourceService.layer(Api, "blog-postings", BlogPostingResource, blogPostingService, {
    ...include,
    handlers: (handlers) =>
      handlers
        .handle("publish", ({ params }) => onBlogPosting(new Publish({ id: params.id })))
        .handle("tag", ({ params, payload }) =>
          onBlogPosting(new Tag({ ...payload, id: params.id })),
        ),
  }),
  ResourceService.layer(Api, "notes", NoteResource, noteService, {
    ...include,
    handlers: (handlers) =>
      handlers
        .handle("publish", ({ params }) => onNote(new Publish({ id: params.id })))
        .handle("tag", ({ params, payload }) => onNote(new Tag({ ...payload, id: params.id }))),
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
