-- Roles gain `updated_at`, the key of the role list order (latest change
-- first). Existing rows are backfilled from `created_at`, so before anyone
-- edits a role the order is by creation.
-- Indexes: none. A site holds a handful of roles, so a sort of the whole table
-- is cheaper than keeping an index in step with every write.
ALTER TABLE "roles" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "roles" SET "updated_at" = "created_at";
