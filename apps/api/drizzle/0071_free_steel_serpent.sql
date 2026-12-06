CREATE TABLE "mobile_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" "push_platform" NOT NULL,
	"version_code" integer NOT NULL,
	"version_name" text NOT NULL,
	"package_name" text NOT NULL,
	"file_name" text,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"mandatory" boolean DEFAULT false NOT NULL,
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mobile_releases_active_has_file" CHECK (not "mobile_releases"."active" or "mobile_releases"."file_name" is not null),
	CONSTRAINT "mobile_releases_version_code_positive" CHECK ("mobile_releases"."version_code" > 0)
);
--> statement-breakpoint
ALTER TABLE "mobile_releases" ADD CONSTRAINT "mobile_releases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_releases_platform_code_idx" ON "mobile_releases" USING btree ("platform","version_code");