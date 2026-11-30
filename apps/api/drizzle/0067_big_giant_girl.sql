CREATE TYPE "public"."unit_kind" AS ENUM('rear-dump-truck', 'dump-truck', 'excavator', 'dozer', 'grader', 'manhaul', 'water-truck', 'other');--> statement-breakpoint
ALTER TABLE "unit_types" ADD COLUMN "kind" "unit_kind" DEFAULT 'other' NOT NULL;--> statement-breakpoint
-- The silhouette each existing type was drawn with on the phone; any other
-- type (BUS, CENTRAL, STANDBY) stays `other` until an admin picks one.
UPDATE "unit_types" SET "kind" = CASE upper(btrim("name"))
  WHEN 'REAR DUMP TRUCK' THEN 'rear-dump-truck'::"unit_kind"
  WHEN 'DUMP TRUCK' THEN 'dump-truck'::"unit_kind"
  WHEN 'EXCAVATOR' THEN 'excavator'::"unit_kind"
  WHEN 'DOZER' THEN 'dozer'::"unit_kind"
  WHEN 'GRADER' THEN 'grader'::"unit_kind"
  WHEN 'MANHAUL TRUCK' THEN 'manhaul'::"unit_kind"
  WHEN 'WATER TRUCK' THEN 'water-truck'::"unit_kind"
  ELSE 'other'::"unit_kind"
END;
