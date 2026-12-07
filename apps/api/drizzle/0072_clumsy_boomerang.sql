CREATE TYPE "public"."photo_submission_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'photo-approved';--> statement-breakpoint
ALTER TYPE "public"."person_notification_kind" ADD VALUE 'photo-rejected';--> statement-breakpoint
CREATE TABLE "employee_photo_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"status" "photo_submission_status" DEFAULT 'pending' NOT NULL,
	"reject_reason" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "employee_photo_submissions" ADD CONSTRAINT "employee_photo_submissions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_photo_submissions" ADD CONSTRAINT "employee_photo_submissions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employee_photo_submissions_one_pending_idx" ON "employee_photo_submissions" USING btree ("employee_id") WHERE "employee_photo_submissions"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "employee_photo_submissions_status_idx" ON "employee_photo_submissions" USING btree ("status","submitted_at");