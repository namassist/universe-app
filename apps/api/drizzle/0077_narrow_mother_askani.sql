-- Integration clients gain `updated_at`, the key of the list order (revoked
-- last, then latest change). Existing rows are backfilled from `created_at`,
-- so before anyone changes anything the order is by creation.
-- Indexes: none. The table holds a few dozen rows.
ALTER TABLE "integration_clients" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "integration_clients" SET "updated_at" = "created_at";
