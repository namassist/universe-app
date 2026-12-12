-- Accounts gain `updated_at`, the key of the list's order (inactive last, then
-- latest admin change). Existing rows are backfilled from `created_at`, so
-- before anyone edits anything the order is by creation.
-- Indexes: none. The table holds a few dozen accounts (hundreds at most), so a
-- sort of the whole table is cheaper than keeping an index in step with every
-- write.
ALTER TABLE "users" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "users" SET "updated_at" = "created_at";
