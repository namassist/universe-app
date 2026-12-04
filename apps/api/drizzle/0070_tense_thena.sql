ALTER TYPE "public"."person_notification_kind" ADD VALUE 'plan-changed';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'plan-reminder';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'simper-expiring';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'roster-changed';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'finger-open';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'board-built';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'board-failed';--> statement-breakpoint
ALTER TYPE "public"."timeline_action" ADD VALUE 'plan-notice' BEFORE 'other';--> statement-breakpoint
ALTER TABLE "person_notifications" ALTER COLUMN "shift" DROP NOT NULL;