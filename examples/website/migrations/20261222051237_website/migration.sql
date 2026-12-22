CREATE SCHEMA "website";
--> statement-breakpoint
CREATE TABLE "website"."Article" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "Article_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "Article_type_valid" CHECK ("type" IN ('Article', 'BlogPosting'))
);
--> statement-breakpoint
CREATE TABLE "website"."Article_version" (
	"id" uuid,
	"version" bigint,
	CONSTRAINT "Article_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."BlogPosting" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "BlogPosting_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "BlogPosting_type_valid" CHECK ("type" IN ('BlogPosting'))
);
--> statement-breakpoint
CREATE TABLE "website"."BlogPosting_version" (
	"id" uuid,
	"version" bigint,
	"slug" text NOT NULL,
	CONSTRAINT "BlogPosting_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."Citation" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "Citation_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "Citation_type_valid" CHECK ("type" IN ('Citation'))
);
--> statement-breakpoint
CREATE TABLE "website"."citation_node" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "citation_node_id_type_unique" UNIQUE("id","type")
);
--> statement-breakpoint
CREATE TABLE "website"."citation_node_version" (
	"id" uuid,
	"version" bigint,
	"action" text NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text,
	CONSTRAINT "citation_node_version_pkey" PRIMARY KEY("id","version"),
	CONSTRAINT "citation_node_version_action_valid" CHECK ("action" IN ('create', 'update', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "website"."Citation_version" (
	"id" uuid,
	"version" bigint,
	"citing" uuid NOT NULL,
	"cited" uuid NOT NULL,
	"open_statements" text,
	CONSTRAINT "Citation_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."Concept" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "Concept_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "Concept_type_valid" CHECK ("type" IN ('Concept'))
);
--> statement-breakpoint
CREATE TABLE "website"."concept_node" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "concept_node_id_type_unique" UNIQUE("id","type")
);
--> statement-breakpoint
CREATE TABLE "website"."concept_node_version" (
	"id" uuid,
	"version" bigint,
	"action" text NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text,
	CONSTRAINT "concept_node_version_pkey" PRIMARY KEY("id","version"),
	CONSTRAINT "concept_node_version_action_valid" CHECK ("action" IN ('create', 'update', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "website"."Concept_version" (
	"id" uuid,
	"version" bigint,
	"label" text NOT NULL,
	"open_statements" text,
	CONSTRAINT "Concept_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."CreativeWork" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "CreativeWork_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "CreativeWork_type_valid" CHECK ("type" IN ('CreativeWork', 'Article', 'BlogPosting', 'Note'))
);
--> statement-breakpoint
CREATE TABLE "website"."CreativeWork_version" (
	"id" uuid,
	"version" bigint,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"status" text NOT NULL,
	"published_at" double precision,
	"author" uuid NOT NULL,
	"about" text[] NOT NULL,
	"open_statements" text,
	CONSTRAINT "CreativeWork_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."document" (
	"hash" bytea PRIMARY KEY GENERATED ALWAYS AS (digest(document::text, 'sha256')) STORED,
	"document" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "website"."Note" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "Note_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "Note_type_valid" CHECK ("type" IN ('Note'))
);
--> statement-breakpoint
CREATE TABLE "website"."Note_version" (
	"id" uuid,
	"version" bigint,
	CONSTRAINT "Note_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."outbox" (
	"seq" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "website"."outbox_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"stream" text NOT NULL,
	"stream_version" bigint NOT NULL,
	"event_index" integer NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	CONSTRAINT "outbox_stream_event_unique" UNIQUE("stream","stream_version","event_index")
);
--> statement-breakpoint
CREATE TABLE "website"."Person" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "Person_id_type_unique" UNIQUE("id","type"),
	CONSTRAINT "Person_type_valid" CHECK ("type" IN ('Person'))
);
--> statement-breakpoint
CREATE TABLE "website"."person_node" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "person_node_id_type_unique" UNIQUE("id","type")
);
--> statement-breakpoint
CREATE TABLE "website"."person_node_version" (
	"id" uuid,
	"version" bigint,
	"action" text NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text,
	CONSTRAINT "person_node_version_pkey" PRIMARY KEY("id","version"),
	CONSTRAINT "person_node_version_action_valid" CHECK ("action" IN ('create', 'update', 'delete'))
);
--> statement-breakpoint
CREATE TABLE "website"."Person_version" (
	"id" uuid,
	"version" bigint,
	"name" text NOT NULL,
	"open_statements" text,
	CONSTRAINT "Person_version_pkey" PRIMARY KEY("id","version")
);
--> statement-breakpoint
CREATE TABLE "website"."work_node" (
	"id" uuid PRIMARY KEY,
	"type" text NOT NULL,
	CONSTRAINT "work_node_id_type_unique" UNIQUE("id","type")
);
--> statement-breakpoint
CREATE TABLE "website"."work_node_version" (
	"id" uuid,
	"version" bigint,
	"action" text NOT NULL,
	"timestamp" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text,
	CONSTRAINT "work_node_version_pkey" PRIMARY KEY("id","version"),
	CONSTRAINT "work_node_version_action_valid" CHECK ("action" IN ('create', 'update', 'delete'))
);
--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "website"."outbox" ("seq") WHERE "published_at" IS NULL;--> statement-breakpoint
ALTER TABLE "website"."Article" ADD CONSTRAINT "Article_id_CreativeWork_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."CreativeWork"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Article" ADD CONSTRAINT "Article_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."CreativeWork"("id","type") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Article_version" ADD CONSTRAINT "Article_version_id_Article_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."Article"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Article_version" ADD CONSTRAINT "Article_version_CreativeWork_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."CreativeWork_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."BlogPosting" ADD CONSTRAINT "BlogPosting_id_Article_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."Article"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."BlogPosting" ADD CONSTRAINT "BlogPosting_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."Article"("id","type") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."BlogPosting_version" ADD CONSTRAINT "BlogPosting_version_id_BlogPosting_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."BlogPosting"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."BlogPosting_version" ADD CONSTRAINT "BlogPosting_version_Article_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."Article_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Citation" ADD CONSTRAINT "Citation_id_citation_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."citation_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Citation" ADD CONSTRAINT "Citation_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."citation_node"("id","type");--> statement-breakpoint
ALTER TABLE "website"."citation_node_version" ADD CONSTRAINT "citation_node_version_id_citation_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."citation_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Citation_version" ADD CONSTRAINT "Citation_version_id_Citation_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."Citation"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Citation_version" ADD CONSTRAINT "Citation_version_citation_node_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."citation_node_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Citation_version" ADD CONSTRAINT "Citation.citing" FOREIGN KEY ("citing") REFERENCES "website"."work_node"("id");--> statement-breakpoint
ALTER TABLE "website"."Citation_version" ADD CONSTRAINT "Citation.cited" FOREIGN KEY ("cited") REFERENCES "website"."work_node"("id");--> statement-breakpoint
ALTER TABLE "website"."Concept" ADD CONSTRAINT "Concept_id_concept_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."concept_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Concept" ADD CONSTRAINT "Concept_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."concept_node"("id","type");--> statement-breakpoint
ALTER TABLE "website"."concept_node_version" ADD CONSTRAINT "concept_node_version_id_concept_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."concept_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Concept_version" ADD CONSTRAINT "Concept_version_id_Concept_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."Concept"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Concept_version" ADD CONSTRAINT "Concept_version_concept_node_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."concept_node_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."CreativeWork" ADD CONSTRAINT "CreativeWork_id_work_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."work_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."CreativeWork" ADD CONSTRAINT "CreativeWork_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."work_node"("id","type") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."CreativeWork_version" ADD CONSTRAINT "CreativeWork_version_id_CreativeWork_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."CreativeWork"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."CreativeWork_version" ADD CONSTRAINT "CreativeWork_version_work_node_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."work_node_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."CreativeWork_version" ADD CONSTRAINT "CreativeWork.author" FOREIGN KEY ("author") REFERENCES "website"."person_node"("id");--> statement-breakpoint
ALTER TABLE "website"."Note" ADD CONSTRAINT "Note_id_CreativeWork_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."CreativeWork"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Note" ADD CONSTRAINT "Note_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."CreativeWork"("id","type") ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Note_version" ADD CONSTRAINT "Note_version_id_Note_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."Note"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Note_version" ADD CONSTRAINT "Note_version_CreativeWork_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."CreativeWork_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Person" ADD CONSTRAINT "Person_id_person_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."person_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Person" ADD CONSTRAINT "Person_id_type_fk" FOREIGN KEY ("id","type") REFERENCES "website"."person_node"("id","type");--> statement-breakpoint
ALTER TABLE "website"."person_node_version" ADD CONSTRAINT "person_node_version_id_person_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."person_node"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Person_version" ADD CONSTRAINT "Person_version_id_Person_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."Person_version" ADD CONSTRAINT "Person_version_person_node_version_fk" FOREIGN KEY ("id","version") REFERENCES "website"."person_node_version"("id","version") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "website"."work_node_version" ADD CONSTRAINT "work_node_version_id_work_node_id_fkey" FOREIGN KEY ("id") REFERENCES "website"."work_node"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE VIEW "website"."Article_view" AS (select "website"."work_node_version"."id", "website"."work_node_version"."version", "website"."work_node_version"."action", "website"."CreativeWork_version"."title", "website"."CreativeWork_version"."body", "website"."CreativeWork_version"."status", "website"."CreativeWork_version"."published_at", "website"."CreativeWork_version"."author", "website"."CreativeWork_version"."about", "website"."CreativeWork_version"."open_statements", "website"."work_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."Article_version" inner join "website"."work_node_version" on (("website"."Article_version"."id" = "website"."work_node_version"."id") and ("website"."Article_version"."version" = "website"."work_node_version"."version")) inner join "website"."work_node" on "website"."Article_version"."id" = "website"."work_node"."id" inner join "website"."CreativeWork_version" on (("website"."Article_version"."id" = "website"."CreativeWork_version"."id") and ("website"."Article_version"."version" = "website"."CreativeWork_version"."version")) inner join "website"."work_node_version" "version_zero" on (("website"."Article_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."work_node_version" "newer" where (("newer"."id" = "website"."Article_version"."id") and ("newer"."version" > "website"."Article_version"."version"))));--> statement-breakpoint
CREATE VIEW "website"."BlogPosting_view" AS (select "website"."work_node_version"."id", "website"."work_node_version"."version", "website"."work_node_version"."action", "website"."CreativeWork_version"."title", "website"."CreativeWork_version"."body", "website"."CreativeWork_version"."status", "website"."CreativeWork_version"."published_at", "website"."CreativeWork_version"."author", "website"."CreativeWork_version"."about", "website"."CreativeWork_version"."open_statements", "website"."BlogPosting_version"."slug", "website"."work_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."BlogPosting_version" inner join "website"."work_node_version" on (("website"."BlogPosting_version"."id" = "website"."work_node_version"."id") and ("website"."BlogPosting_version"."version" = "website"."work_node_version"."version")) inner join "website"."work_node" on "website"."BlogPosting_version"."id" = "website"."work_node"."id" inner join "website"."CreativeWork_version" on (("website"."BlogPosting_version"."id" = "website"."CreativeWork_version"."id") and ("website"."BlogPosting_version"."version" = "website"."CreativeWork_version"."version")) cross join lateral (select  from "website"."Article_version" where (("website"."BlogPosting_version"."id" = "website"."Article_version"."id") and ("website"."BlogPosting_version"."version" = "website"."Article_version"."version")) offset 0) "tail" inner join "website"."work_node_version" "version_zero" on (("website"."BlogPosting_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."work_node_version" "newer" where (("newer"."id" = "website"."BlogPosting_version"."id") and ("newer"."version" > "website"."BlogPosting_version"."version"))));--> statement-breakpoint
CREATE VIEW "website"."Citation_view" AS (select "website"."citation_node_version"."id", "website"."citation_node_version"."version", "website"."citation_node_version"."action", "website"."Citation_version"."citing", "website"."Citation_version"."cited", "website"."Citation_version"."open_statements", "website"."citation_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."Citation_version" inner join "website"."citation_node_version" on (("website"."Citation_version"."id" = "website"."citation_node_version"."id") and ("website"."Citation_version"."version" = "website"."citation_node_version"."version")) inner join "website"."citation_node" on "website"."Citation_version"."id" = "website"."citation_node"."id" inner join "website"."citation_node_version" "version_zero" on (("website"."Citation_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."citation_node_version" "newer" where (("newer"."id" = "website"."Citation_version"."id") and ("newer"."version" > "website"."Citation_version"."version"))));--> statement-breakpoint
CREATE VIEW "website"."Concept_view" AS (select "website"."concept_node_version"."id", "website"."concept_node_version"."version", "website"."concept_node_version"."action", "website"."Concept_version"."label", "website"."Concept_version"."open_statements", "website"."concept_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."Concept_version" inner join "website"."concept_node_version" on (("website"."Concept_version"."id" = "website"."concept_node_version"."id") and ("website"."Concept_version"."version" = "website"."concept_node_version"."version")) inner join "website"."concept_node" on "website"."Concept_version"."id" = "website"."concept_node"."id" inner join "website"."concept_node_version" "version_zero" on (("website"."Concept_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."concept_node_version" "newer" where (("newer"."id" = "website"."Concept_version"."id") and ("newer"."version" > "website"."Concept_version"."version"))));--> statement-breakpoint
CREATE VIEW "website"."CreativeWork_view" AS (select "website"."work_node_version"."id", "website"."work_node_version"."version", "website"."work_node_version"."action", "website"."CreativeWork_version"."title", "website"."CreativeWork_version"."body", "website"."CreativeWork_version"."status", "website"."CreativeWork_version"."published_at", "website"."CreativeWork_version"."author", "website"."CreativeWork_version"."about", "website"."CreativeWork_version"."open_statements", "website"."work_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."CreativeWork_version" inner join "website"."work_node_version" on (("website"."CreativeWork_version"."id" = "website"."work_node_version"."id") and ("website"."CreativeWork_version"."version" = "website"."work_node_version"."version")) inner join "website"."work_node" on "website"."CreativeWork_version"."id" = "website"."work_node"."id" inner join "website"."work_node_version" "version_zero" on (("website"."CreativeWork_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."work_node_version" "newer" where (("newer"."id" = "website"."CreativeWork_version"."id") and ("newer"."version" > "website"."CreativeWork_version"."version"))));--> statement-breakpoint
CREATE VIEW "website"."Note_view" AS (select "website"."work_node_version"."id", "website"."work_node_version"."version", "website"."work_node_version"."action", "website"."CreativeWork_version"."title", "website"."CreativeWork_version"."body", "website"."CreativeWork_version"."status", "website"."CreativeWork_version"."published_at", "website"."CreativeWork_version"."author", "website"."CreativeWork_version"."about", "website"."CreativeWork_version"."open_statements", "website"."work_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."Note_version" inner join "website"."work_node_version" on (("website"."Note_version"."id" = "website"."work_node_version"."id") and ("website"."Note_version"."version" = "website"."work_node_version"."version")) inner join "website"."work_node" on "website"."Note_version"."id" = "website"."work_node"."id" inner join "website"."CreativeWork_version" on (("website"."Note_version"."id" = "website"."CreativeWork_version"."id") and ("website"."Note_version"."version" = "website"."CreativeWork_version"."version")) inner join "website"."work_node_version" "version_zero" on (("website"."Note_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."work_node_version" "newer" where (("newer"."id" = "website"."Note_version"."id") and ("newer"."version" > "website"."Note_version"."version"))));--> statement-breakpoint
CREATE VIEW "website"."Person_view" AS (select "website"."person_node_version"."id", "website"."person_node_version"."version", "website"."person_node_version"."action", "website"."Person_version"."name", "website"."Person_version"."open_statements", "website"."person_node_version"."timestamp", "version_zero"."timestamp" as "created_at" from "website"."Person_version" inner join "website"."person_node_version" on (("website"."Person_version"."id" = "website"."person_node_version"."id") and ("website"."Person_version"."version" = "website"."person_node_version"."version")) inner join "website"."person_node" on "website"."Person_version"."id" = "website"."person_node"."id" inner join "website"."person_node_version" "version_zero" on (("website"."Person_version"."id" = "version_zero"."id") and ("version_zero"."version" = 0)) where not exists (select 1 from "website"."person_node_version" "newer" where (("newer"."id" = "website"."Person_version"."id") and ("newer"."version" > "website"."Person_version"."version"))));