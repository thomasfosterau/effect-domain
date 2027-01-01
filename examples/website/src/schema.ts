/**
 * The domain's tables in PostgreSQL: a version-chain tree per aggregate, the
 * leaf views its reads run on, open statements and the outbox. After a
 * change, generate a migration with
 * `vp exec drizzle-kit generate --name <slug>`.
 */
import { makeTreeTables, makeTreeViews } from "@thomasfosterau/effect-drizzle-ext/VersionedChain";
import { DomainStore, OntologyTree } from "@thomasfosterau/effect-drizzle-ext-domain";
import { documentColumns } from "@thomasfosterau/effect-drizzle-ext-pg/Documents";
import { outboxColumns, outboxConstraints } from "@thomasfosterau/effect-drizzle-ext-pg/Outbox";
import { Relationship } from "@thomasfosterau/effect-domain";
import type { AnyPgColumn, ExtraConfigColumn } from "drizzle-orm/pg-core";
import { doublePrecision, foreignKey, pgSchema, text, uuid } from "drizzle-orm/pg-core";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import { Citations, Concepts, People, Works } from "./Domain.ts";

export const website = pgSchema("website");

const builders = {
  text: (column: string) => text(column),
  textArray: (column: string) => text(column).array(),
  double: (column: string) => doublePrecision(column),
  uuid: (column: string) => uuid(column),
};

/** A to-one relationship's foreign key, named so a violation is its typed rejection (`REL-001`). */
const references =
  (type: string, targets: Readonly<globalThis.Record<string, () => AnyPgColumn>>) =>
  (table: globalThis.Record<string, ExtraConfigColumn>) =>
    Array.filterMap(Record.toEntries(targets), ([field, target]) =>
      Result.map(
        Result.fromOption(Record.get(table, field), () => undefined),
        (column) =>
          foreignKey({
            name: Relationship.constraintName(type, field),
            columns: [column],
            foreignColumns: [target()],
          }),
      ),
    );

const personTree = OntologyTree.make(People);
const personTables = makeTreeTables(personTree, {
  schema: website,
  builders,
  root: { identity: "person_node" },
});
const personViews = makeTreeViews(personTree, personTables, { schema: website });

const conceptTree = OntologyTree.make(Concepts);
const conceptTables = makeTreeTables(conceptTree, {
  schema: website,
  builders,
  root: { identity: "concept_node" },
});
const conceptViews = makeTreeViews(conceptTree, conceptTables, { schema: website });

const workTree = OntologyTree.make(Works);
const workTables = makeTreeTables(workTree, {
  schema: website,
  builders,
  root: { identity: "work_node" },
  levels: {
    CreativeWork: {
      refinable: true,
      extraConstraints: references("CreativeWork", {
        author: () => personTables.root.identity.id,
      }),
    },
    Article: { refinable: true },
  },
});
const workViews = makeTreeViews(workTree, workTables, { schema: website });

const citationTree = OntologyTree.make(Citations);
const citationTables = makeTreeTables(citationTree, {
  schema: website,
  builders,
  root: { identity: "citation_node" },
  levels: {
    Citation: {
      extraConstraints: references("Citation", {
        citing: () => workTables.root.identity.id,
        cited: () => workTables.root.identity.id,
      }),
    },
  },
});
const citationViews = makeTreeViews(citationTree, citationTables, { schema: website });

export const outbox = website.table("outbox", outboxColumns(), outboxConstraints("outbox"));
export const documents = website.table("document", documentColumns());
/** What `SqlDomainStore` keeps for the hosted model: its events, receipts and views. */
export const domainStore = DomainStore.makeTables({ schema: website });
export const { streams, entries, receipts, consumers } = domainStore;

// ---------------------------------------------------------------------------
// Each aggregate's storage, and every table and view by name for drizzle-kit
// ---------------------------------------------------------------------------

export const people = { tree: personTree, tables: personTables, views: personViews };
export const concepts = { tree: conceptTree, tables: conceptTables, views: conceptViews };
export const works = { tree: workTree, tables: workTables, views: workViews };
export const citations = { tree: citationTree, tables: citationTables, views: citationViews };

/** A type's tables or view: the tree was derived from the ontology, so it has every type's. */
const declared = <A>(levels: Readonly<globalThis.Record<string, A>>, type: string): A =>
  Option.match(Record.get(levels, type), {
    onNone: () => {
      throw new globalThis.Error(`the schema has no table or view for ${type}`);
    },
    onSome: (level) => level,
  });

export const personNode = personTables.root.identity;
export const personNodeVersion = personTables.root.version;
const personLevel = declared(personTables.levels, "Person");
export const person = personLevel.stable;
export const personVersion = personLevel.version;
export const personView = declared(personViews.leaves, "Person");

export const conceptNode = conceptTables.root.identity;
export const conceptNodeVersion = conceptTables.root.version;
const conceptLevel = declared(conceptTables.levels, "Concept");
export const concept = conceptLevel.stable;
export const conceptVersion = conceptLevel.version;
export const conceptView = declared(conceptViews.leaves, "Concept");

export const workNode = workTables.root.identity;
export const workNodeVersion = workTables.root.version;
const creativeWorkLevel = declared(workTables.levels, "CreativeWork");
export const creativeWork = creativeWorkLevel.stable;
export const creativeWorkVersion = creativeWorkLevel.version;
export const creativeWorkView = declared(workViews.leaves, "CreativeWork");
const articleLevel = declared(workTables.levels, "Article");
export const article = articleLevel.stable;
export const articleVersion = articleLevel.version;
export const articleView = declared(workViews.leaves, "Article");
const blogPostingLevel = declared(workTables.levels, "BlogPosting");
export const blogPosting = blogPostingLevel.stable;
export const blogPostingVersion = blogPostingLevel.version;
export const blogPostingView = declared(workViews.leaves, "BlogPosting");
const noteLevel = declared(workTables.levels, "Note");
export const note = noteLevel.stable;
export const noteVersion = noteLevel.version;
export const noteView = declared(workViews.leaves, "Note");

export const citationNode = citationTables.root.identity;
export const citationNodeVersion = citationTables.root.version;
const citationLevel = declared(citationTables.levels, "Citation");
export const citation = citationLevel.stable;
export const citationVersion = citationLevel.version;
export const citationView = declared(citationViews.leaves, "Citation");
