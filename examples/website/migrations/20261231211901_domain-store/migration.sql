CREATE TABLE "website"."effect_domain_consumers" (
	"model" text,
	"consumer" text,
	CONSTRAINT "effect_domain_consumers_pkey" PRIMARY KEY("model","consumer")
);
--> statement-breakpoint
CREATE TABLE "website"."effect_domain_entries" (
	"model" text,
	"source" text,
	"stream_key" text,
	"seq" integer,
	"entry" jsonb NOT NULL,
	CONSTRAINT "effect_domain_entries_pkey" PRIMARY KEY("model","source","stream_key","seq")
);
--> statement-breakpoint
CREATE TABLE "website"."effect_domain_receipts" (
	"model" text,
	"source" text,
	"stream_key" text,
	"command_id" text,
	"result" jsonb NOT NULL,
	CONSTRAINT "effect_domain_receipts_pkey" PRIMARY KEY("model","source","stream_key","command_id")
);
--> statement-breakpoint
CREATE TABLE "website"."effect_domain_streams" (
	"model" text,
	"source" text,
	"stream_key" text,
	"revision" integer NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb,
	CONSTRAINT "effect_domain_streams_pkey" PRIMARY KEY("model","source","stream_key")
);
