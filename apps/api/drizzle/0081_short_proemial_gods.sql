-- Roles gain `key`: which seeded role a row is, whatever it is named later, so
-- that `slug` can follow the name on rename (#292). The rows the seed made are
-- backfilled from `slug`, which no rename has ever changed until now. Every
-- other role was made by an administrator and has no key.
ALTER TABLE "roles" ADD COLUMN "key" text;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_key_unique" UNIQUE("key");--> statement-breakpoint
UPDATE "roles" SET "key" = "slug" WHERE "slug" IN ('superadmin', 'admin', 'manajer', 'manpower', 'medic', 'user', 'pengawas-lapangan');
