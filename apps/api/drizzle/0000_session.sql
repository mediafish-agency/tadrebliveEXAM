CREATE TABLE "session" (
	"id_hash" text PRIMARY KEY NOT NULL,
	"moodle_user_id" integer,
	"moodle_token" text,
	"device_token" text,
	"lang" text DEFAULT 'ar' NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_hash" text
);
--> statement-breakpoint
CREATE INDEX "session_last_seen_idx" ON "session" USING btree ("last_seen_at");