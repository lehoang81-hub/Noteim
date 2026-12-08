CREATE TABLE "noteim"."app_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text DEFAULT 'client' NOT NULL,
	"code" text NOT NULL,
	"message" text NOT NULL,
	"route" text,
	"user_id" uuid,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "noteim"."beta_allowlist" (
	"email" text PRIMARY KEY NOT NULL,
	"note" text,
	"added_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "noteim"."feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"email" text,
	"category" text DEFAULT 'general' NOT NULL,
	"message" text NOT NULL,
	"page_path" text,
	"locale" text DEFAULT 'vi' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "noteim"."app_errors" ADD CONSTRAINT "app_errors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "noteim"."feedback" ADD CONSTRAINT "feedback_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "app_errors_created_idx" ON "noteim"."app_errors" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "feedback_created_idx" ON "noteim"."feedback" USING btree ("created_at");

--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "noteim"."beta_allowlist",
      "noteim"."feedback",
      "noteim"."app_errors"
    TO "noteim_app";
  END IF;
END $$;