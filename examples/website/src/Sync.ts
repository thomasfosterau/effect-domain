/**
 * The same domain over legation: a collection per type, the works' commands
 * as named mutations that a client decides offline and the server decides
 * again, and the reads that have an exact predicate as named queries.
 */
import * as Array from "effect/Array";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { Read } from "@thomasfosterau/effect-domain";
import * as Query from "@thomasfosterau/effect-ext/Query";
import {
  Authorization,
  Client,
  MemoryBackend,
  Mutation,
  Query as NamedQuery,
  Server,
  Transport,
} from "@thomasfosterau/legation";
import { Collections, Commands, Reads } from "@thomasfosterau/legation-domain";
import {
  all,
  Backlinks,
  Citations,
  Concepts,
  NotesAbout,
  ontology,
  People,
  PublishedPosts,
  WorkAggregate,
  Works,
} from "./Domain.ts";

const collections = Collections.make(ontology);

export const works = Commands.make(Works, { collections, client: WorkAggregate });
export const people = Commands.make(People, { collections });
export const concepts = Commands.make(Concepts, { collections });
export const citations = Commands.make(Citations, { collections });

/**
 * The reads a client subscribes to by name. `NotesAbout` crosses a to-many
 * relationship, which no predicate joins, so a client syncs the notes and
 * concepts and runs it over the replica ({@link notesAbout}).
 */
const named = [
  Reads.named(collections, PublishedPosts),
  Reads.named(collections, Backlinks),
  Reads.named(collections, all.Note),
  Reads.named(collections, all.Concept),
];

type Services =
  | Commands.Services<"Person">
  | Commands.Services<"Concept">
  | Commands.Services<"CreativeWork">
  | typeof WorkAggregate.Identifier
  | Commands.Services<"Citation">;

/** A sync server executing commands on `services`, and clients over in-process transports. */
export const make = Effect.fn("Sync.make")(function* (services: Context.Context<Services>) {
  const backend = yield* MemoryBackend.make({
    ...people.handlers(() => services),
    ...concepts.handlers(() => services),
    ...works.handlers(() => services),
    ...citations.handlers(() => services),
  });
  const server = yield* Server.make({
    backend,
    auth: {
      policy: Authorization.policy(
        Record.fromEntries(
          Array.map([...collections.nodes.collections.keys()], (name) => [
            name,
            Authorization.allowAll,
          ]),
        ),
        { collections: collections.nodes.collections },
      ),
    },
    queries: NamedQuery.resolver(named),
  });
  const mutations = yield* Mutation.registryFrom(
    [],
    people.registry,
    concepts.registry,
    works.registry,
    citations.registry,
  );
  /** A client that syncs only when it pushes or pulls. */
  const client = Effect.fnUntraced(function* (group: string) {
    const clientGroupId = Client.ClientGroupId.make(group);
    const { engine } = yield* Client.make({
      nodes: collections.nodes,
      mutations,
      clientGroupId,
      transport: yield* Transport.makeInMemory(server.handler, clientGroupId),
      queries: NamedQuery.registry(named),
      sync: false,
    });

    return engine;
  });

  return { client };
});

/** `NotesAbout` over the notes and concepts a client has synced. */
export const notesAbout = (
  rows: ReadonlyArray<{ readonly id: string; readonly value: unknown }>,
  concept: string,
) =>
  Effect.map(
    Effect.forEach(
      rows,
      ({ id, value }) =>
        Effect.map(
          collections.instanceOf(value),
          Option.map((instance) => ({ id, instance })),
        ),
      { concurrency: 1 },
    ),
    (instances) => Read.evaluate(NotesAbout, Array.getSomes(instances), { concept }, Query.make()),
  );
