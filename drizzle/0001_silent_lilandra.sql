ALTER TABLE "claim" ADD COLUMN "signup_event_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_signup_event_id_signup_event_id_fk" FOREIGN KEY ("signup_event_id") REFERENCES "public"."signup_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_claim_per_member_per_event" ON "claim" USING btree ("signup_event_id","member_id") WHERE "claim"."status" in ('reserved','confirmed');--> statement-breakpoint
CREATE INDEX "claim_by_event" ON "claim" USING btree ("signup_event_id");