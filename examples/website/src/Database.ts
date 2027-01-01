/**
 * effect-domain's ports over the website's tables: the transaction, a
 * repository per aggregate, the outbox and every read.
 */
import {
  InstanceRepository,
  Outbox,
  Reads,
  Transaction,
} from "@thomasfosterau/effect-drizzle-ext-domain";
import { makeVersionChain } from "@thomasfosterau/effect-drizzle-ext-pg/Chain";
import { makeDocumentStore } from "@thomasfosterau/effect-drizzle-ext-pg/Documents";
import { makeOutbox } from "@thomasfosterau/effect-drizzle-ext-pg/Outbox";
import { makePgDatabase } from "@thomasfosterau/effect-drizzle-ext-pg/PgDatabase";
import { OpenStatement } from "@thomasfosterau/effect-domain";
import * as DomainPlatform from "@thomasfosterau/effect-domain/DomainPlatform";
import * as SqlDomainStore from "@thomasfosterau/effect-domain/SqlDomainStore";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  all,
  Backlinks,
  Citations,
  Concepts,
  NotesAbout,
  People,
  PublishedPosts,
  Works,
} from "./Domain.ts";
import { Website } from "./Model.ts";
import { citations, concepts, documents, outbox, people, works } from "./schema.ts";

export const database = makePgDatabase({ relations: {}, key: "Website/Database" });
const { CurrentTransaction } = database;

const statements = makeDocumentStore({
  table: documents,
  document: Schema.toCodecJson(OpenStatement.Statements),
  CurrentTransaction,
});

const repositories = Layer.mergeAll(
  InstanceRepository.layer(People, {
    chain: makeVersionChain({ ...people, CurrentTransaction }),
    statements,
    CurrentTransaction,
  }),
  InstanceRepository.layer(Concepts, {
    chain: makeVersionChain({ ...concepts, CurrentTransaction }),
    statements,
    CurrentTransaction,
  }),
  InstanceRepository.layer(Works, {
    chain: makeVersionChain({ ...works, CurrentTransaction }),
    statements,
    CurrentTransaction,
  }),
  InstanceRepository.layer(Citations, {
    chain: makeVersionChain({ ...citations, CurrentTransaction }),
    statements,
    CurrentTransaction,
  }),
);

const reading = {
  storage: [people, concepts, works, citations],
  readHandle: database.readHandle,
};

const reads = Layer.mergeAll(
  Reads.layer(PublishedPosts, reading),
  Reads.layer(NotesAbout, reading),
  Reads.layer(Backlinks, reading),
  Reads.layer(all.Person, reading),
  Reads.layer(all.Concept, reading),
  Reads.layer(all.CreativeWork, reading),
  Reads.layer(all.Article, reading),
  Reads.layer(all.BlogPosting, reading),
  Reads.layer(all.Note, reading),
  Reads.layer(all.Citation, reading),
);

/** Every port the domain needs, over the database client. */
const ports = Layer.mergeAll(
  Transaction.layer(database),
  Outbox.layer({ outbox: makeOutbox({ table: outbox, CurrentTransaction }), CurrentTransaction }),
  repositories,
  reads,
  // On the client the database is built on, so its statements join the open transaction.
  SqlDomainStore.layer({ prefix: "website.effect_domain_" }),
);

/** The ports, and the works' model hosted on them. */
export const DomainLive = Website.layer(Layer.empty).pipe(
  Layer.provideMerge(DomainPlatform.layer([Works])),
  Layer.provideMerge(ports),
);
