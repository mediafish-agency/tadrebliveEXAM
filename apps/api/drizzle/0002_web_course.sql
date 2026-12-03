CREATE TABLE "web_course" (
	"moodle_course_id" integer PRIMARY KEY NOT NULL,
	"published" boolean DEFAULT false NOT NULL,
	"sequence" integer DEFAULT 0 NOT NULL,
	"slug" text NOT NULL,
	"title" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"summary" jsonb DEFAULT '{"ar":"","en":""}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" integer,
	CONSTRAINT "web_course_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "web_course" ADD CONSTRAINT "web_course_updated_by_admin_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."admin_user"("id") ON DELETE set null ON UPDATE no action;