CREATE TABLE "noteim"."intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"data" jsonb NOT NULL,
	"needs_confirmation" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_segment_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"input_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "noteim"."intents" ADD CONSTRAINT "intents_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "noteim"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "noteim"."intents" ADD CONSTRAINT "intents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "intents_session_idx" ON "noteim"."intents" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "intents_session_hash_idx" ON "noteim"."intents" USING btree ("session_id","input_hash");--> statement-breakpoint
CREATE INDEX "intents_user_idx" ON "noteim"."intents" USING btree ("user_id");
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."intents" TO "noteim_app";
  END IF;
END $$;