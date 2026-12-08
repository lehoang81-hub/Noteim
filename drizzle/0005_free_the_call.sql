ALTER TABLE "noteim"."session_details" ADD COLUMN "mindmap_json" jsonb;--> statement-breakpoint
ALTER TABLE "noteim"."session_details" ADD COLUMN "mindmap_hash" text;--> statement-breakpoint
ALTER TABLE "noteim"."session_details" ADD COLUMN "mindmap_generated_count" integer DEFAULT 0 NOT NULL;