ALTER TABLE "noteim"."beta_allowlist" ADD COLUMN "doctor_beta_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "is_health_data" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."users" ADD COLUMN "doctor_prefs" jsonb;--> statement-breakpoint
CREATE INDEX "sessions_user_health_idx" ON "noteim"."sessions" USING btree ("user_id","is_health_data");
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."beta_allowlist" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."sessions" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."users" TO "noteim_app";
  END IF;
END
$$;