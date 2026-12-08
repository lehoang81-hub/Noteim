CREATE TABLE "noteim"."terms_acceptances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"terms_version" text NOT NULL,
	"privacy_version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locale" text DEFAULT 'vi' NOT NULL,
	"ip_hash" text
);
--> statement-breakpoint
ALTER TABLE "noteim"."sessions" ADD COLUMN "quota_reserved_sec" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "noteim"."terms_acceptances" ADD CONSTRAINT "terms_acceptances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "terms_acceptances_user_versions_key" ON "noteim"."terms_acceptances" USING btree ("user_id","terms_version","privacy_version");--> statement-breakpoint
CREATE INDEX "terms_acceptances_user_accepted_idx" ON "noteim"."terms_acceptances" USING btree ("user_id","accepted_at");