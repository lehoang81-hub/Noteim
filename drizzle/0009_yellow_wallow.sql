ALTER TABLE "noteim"."sessions" ADD COLUMN "geo_lat" double precision;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "geo_lng" double precision;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "geo_accuracy_m" real;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "geo_captured_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "geo_label" text;--> statement-breakpoint
ALTER TABLE "noteim"."users" ADD COLUMN "geo_tagging_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."sessions" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."users" TO "noteim_app";
  END IF;
END $$;