CREATE TABLE "claim" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"spot_id" uuid NOT NULL,
	"status" text NOT NULL,
	"member_id" text NOT NULL,
	"member_display" text NOT NULL,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	CONSTRAINT "status_valid" CHECK ("claim"."status" in ('reserved','confirmed','released'))
);
--> statement-breakpoint
CREATE TABLE "lane" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"name" text NOT NULL,
	"spot_count" integer NOT NULL,
	CONSTRAINT "lane_name_length" CHECK (char_length(btrim("lane"."name")) between 1 and 40),
	CONSTRAINT "lane_spot_range" CHECK ("lane"."spot_count" between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "share_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" uuid NOT NULL,
	"token" text NOT NULL,
	CONSTRAINT "share_link_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "signup_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"swim_date" date NOT NULL,
	"swim_time" time NOT NULL,
	"release_time" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "release_before_swim" CHECK ("signup_event"."release_time" <= ("signup_event"."swim_date" + "signup_event"."swim_time"))
);
--> statement-breakpoint
CREATE TABLE "social_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"event_date" date NOT NULL,
	"description" text NOT NULL,
	CONSTRAINT "social_title_length" CHECK (char_length(btrim("social_event"."title")) between 1 and 120),
	CONSTRAINT "social_description_length" CHECK (char_length(btrim("social_event"."description")) between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "spot" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lane_id" uuid NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "claim" ADD CONSTRAINT "claim_spot_id_spot_id_fk" FOREIGN KEY ("spot_id") REFERENCES "public"."spot"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lane" ADD CONSTRAINT "lane_event_id_signup_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."signup_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share_link" ADD CONSTRAINT "share_link_event_id_signup_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."signup_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spot" ADD CONSTRAINT "spot_lane_id_lane_id_fk" FOREIGN KEY ("lane_id") REFERENCES "public"."lane"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_claim_per_spot" ON "claim" USING btree ("spot_id") WHERE "claim"."status" in ('reserved','confirmed');--> statement-breakpoint
CREATE UNIQUE INDEX "lane_name_unique_per_event" ON "lane" USING btree ("event_id","name");--> statement-breakpoint
CREATE INDEX "lane_by_event" ON "lane" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "share_link_token_unique" ON "share_link" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "spot_unique_position" ON "spot" USING btree ("lane_id","position");--> statement-breakpoint
CREATE INDEX "spot_by_lane" ON "spot" USING btree ("lane_id");