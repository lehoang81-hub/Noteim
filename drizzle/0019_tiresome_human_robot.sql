ALTER TABLE "noteim"."sessions" ADD COLUMN "sensitivity" text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."beta_allowlist" ADD COLUMN "kts_beta_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."users" ADD COLUMN "kts_prefs" jsonb;--> statement-breakpoint
-- P3-01 Chỉnh sửa A: ĐIỀN dữ liệu cũ (không chỉ ánh xạ khi đọc) — medical trước privileged
UPDATE "noteim"."sessions" SET "sensitivity" = 'medical' WHERE "is_health_data" = true;--> statement-breakpoint
UPDATE "noteim"."sessions" SET "sensitivity" = 'privileged' WHERE "is_health_data" <> true AND "is_privileged" = true;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."beta_allowlist" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."sessions" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."users" TO "noteim_app";
  END IF;
END
$$;
