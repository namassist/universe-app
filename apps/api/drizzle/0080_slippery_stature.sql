-- Unit status history keeps who made each change (#204): the actor's user id,
-- cleared when that user is removed, and their name as it was. Rows written
-- before this have neither, and are not backfilled: who made them is unknown.
-- Indexes: none on actor_user_id. Removing a user scans the table for the
-- set-null, which is rare and the table is small; nothing reads by actor.
ALTER TABLE "unit_status_history" ADD COLUMN "actor_user_id" uuid;--> statement-breakpoint
ALTER TABLE "unit_status_history" ADD COLUMN "actor_name" text;--> statement-breakpoint
ALTER TABLE "unit_status_history" ADD CONSTRAINT "unit_status_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;