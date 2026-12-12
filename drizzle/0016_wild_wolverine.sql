CREATE TABLE "noteim"."mcp_auth_codes" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"code_challenge" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"scope" text NOT NULL,
	"resource" text,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "noteim"."mcp_clients" (
	"client_id" text PRIMARY KEY NOT NULL,
	"client_name" text NOT NULL,
	"redirect_uris" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "noteim"."mcp_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"access_token_hash" text NOT NULL,
	"refresh_token_hash" text NOT NULL,
	"family_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"resource" text,
	"expires_at" timestamp with time zone NOT NULL,
	"refresh_expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"rotated_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "noteim"."mcp_auth_codes" ADD CONSTRAINT "mcp_auth_codes_client_id_mcp_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "noteim"."mcp_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "noteim"."mcp_auth_codes" ADD CONSTRAINT "mcp_auth_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "noteim"."mcp_tokens" ADD CONSTRAINT "mcp_tokens_client_id_mcp_clients_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "noteim"."mcp_clients"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "noteim"."mcp_tokens" ADD CONSTRAINT "mcp_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "noteim"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_auth_codes_user_idx" ON "noteim"."mcp_auth_codes" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mcp_auth_codes_expires_idx" ON "noteim"."mcp_auth_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_tokens_access_hash_key" ON "noteim"."mcp_tokens" USING btree ("access_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_tokens_refresh_hash_key" ON "noteim"."mcp_tokens" USING btree ("refresh_token_hash");--> statement-breakpoint
CREATE INDEX "mcp_tokens_family_idx" ON "noteim"."mcp_tokens" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "mcp_tokens_user_idx" ON "noteim"."mcp_tokens" USING btree ("user_id");

--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'noteim_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."mcp_clients" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."mcp_auth_codes" TO "noteim_app";
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "noteim"."mcp_tokens" TO "noteim_app";
  END IF;
END
$$;