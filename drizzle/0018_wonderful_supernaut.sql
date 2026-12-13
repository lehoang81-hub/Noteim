ALTER TABLE "noteim"."beta_allowlist" ADD COLUMN "lawyer_beta_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."beta_allowlist" ADD COLUMN "lawyer_mcp_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "is_privileged" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "mcp_allowed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."users" ADD COLUMN "lawyer_prefs" jsonb;--> statement-breakpoint
CREATE INDEX "sessions_user_privileged_idx" ON "noteim"."sessions" USING btree ("user_id","is_privileged");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."beta_allowlist" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."sessions" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."users" TO "noteim_app";
  END IF;
END
$$;