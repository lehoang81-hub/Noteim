-- P2-01 Gói sinh viên: chỉ ADD COLUMN có DEFAULT (khuôn 0019 — additive, không đổi/xóa cột nào).
-- Lưu ý: 3 cột của 0019 (kts_beta_enabled, sensitivity, kts_prefs) KHÔNG lặp lại ở đây
-- dù snapshot meta thiếu 0019_snapshot.json — drizzle sinh dư đã được lược bỏ thủ công.
ALTER TABLE "noteim"."beta_allowlist" ADD COLUMN "student_beta_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."users" ADD COLUMN "student_prefs" jsonb;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."beta_allowlist" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."users" TO "noteim_app";
  END IF;
END
$$;
