CREATE TABLE "location" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	CONSTRAINT "location_name_length" CHECK (char_length(btrim("location"."name")) between 1 and 120),
	CONSTRAINT "location_address_length" CHECK (char_length(btrim("location"."address")) between 1 and 200),
	CONSTRAINT "location_lat_range" CHECK ("location"."lat" between -90 and 90),
	CONSTRAINT "location_lng_range" CHECK ("location"."lng" between -180 and 180)
);
--> statement-breakpoint
ALTER TABLE "swim" ADD COLUMN "location_id" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "location_name_unique" ON "location" USING btree (lower(btrim("name")));--> statement-breakpoint
ALTER TABLE "swim" ADD CONSTRAINT "swim_location_id_location_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."location"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "swim_by_location" ON "swim" USING btree ("location_id");--> statement-breakpoint
-- Backfill: every swim existing before locations became real data gets the
-- venue the sign-up page used to show as a hardcoded placeholder, so members
-- see no change until an admin edits the location.
INSERT INTO "location" ("name", "address", "lat", "lng") VALUES ('UCL Pool', 'Gower Street, London WC1E 6BT', 51.5246, -0.134);--> statement-breakpoint
UPDATE "swim" SET "location_id" = (SELECT "id" FROM "location" WHERE lower(btrim("name")) = 'ucl pool');