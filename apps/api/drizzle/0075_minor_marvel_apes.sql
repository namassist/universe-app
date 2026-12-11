-- Units gain `updated_at`, the key of the register's order (inactive last, then
-- latest registry change). Existing rows are backfilled from `created_at`, so
-- before anyone edits anything the order is by creation.
-- Indexes: none. The register holds about 430 units (at most about 1,000
-- expected), so a sort of the whole table is cheaper than keeping an index in
-- step with every write.
ALTER TABLE "units" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "units" SET "updated_at" = "created_at";
