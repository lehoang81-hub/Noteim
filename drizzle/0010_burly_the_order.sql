CREATE TABLE "noteim"."session_outputs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb,
	"version" integer DEFAULT 1 NOT NULL,
	"input_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "noteim"."session_outputs" ADD CONSTRAINT "session_outputs_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "noteim"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "noteim"."session_outputs" ADD CONSTRAINT "session_outputs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "session_outputs_session_kind_idx" ON "noteim"."session_outputs" USING btree ("session_id","kind");--> statement-breakpoint
CREATE INDEX "session_outputs_user_idx" ON "noteim"."session_outputs" USING btree ("user_id");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."session_outputs" TO "noteim_app";
  END IF;
END $$;