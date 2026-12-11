-- Catalogue entries gain `updated_at`, the key of the list order (inactive
-- last, then latest change). Existing rows are backfilled from `created_at`,
-- so before anyone edits anything the order is by creation.
-- Indexes: none. The largest catalogue holds about 500 rows, so a sort of the
-- whole table is cheaper than keeping an index in step with every write.
ALTER TABLE "companies" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "departments" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "mess" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "positions" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "simper_codes" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "simper_types" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "unit_brands" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "unit_classes" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "unit_models" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "unit_types" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "companies" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "departments" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "mess" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "positions" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "simper_codes" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "simper_types" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "unit_brands" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "unit_classes" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "unit_models" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "unit_types" SET "updated_at" = "created_at";
