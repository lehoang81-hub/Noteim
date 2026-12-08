CREATE TABLE "noteim"."share_rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"blocked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "share_rate_limits_updated_idx" ON "noteim"."share_rate_limits" USING btree ("updated_at");

--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."share_rate_limits" TO "noteim_app";
  END IF;
END $$;