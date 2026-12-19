ALTER TABLE "projects" DROP CONSTRAINT "projects_status_check";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "stage" text DEFAULT 'design' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "stage_changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE INDEX "projects_company_stage_idx" ON "projects" USING btree ("company_id","stage") WHERE "projects"."deleted_at" IS NULL;--> statement-breakpoint
-- Old statuses map onto stages: draft is design, presented is proposed; won, lost, installed stay.
UPDATE "projects" SET
  "stage" = CASE "status" WHEN 'draft' THEN 'design' WHEN 'presented' THEN 'proposed' ELSE "status" END,
  "stage_changed_at" = "updated_at";--> statement-breakpoint
ALTER TABLE "projects" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_stage_check" CHECK ("projects"."stage" IN ('lead', 'design', 'proposed', 'won', 'ordered', 'installed', 'handed_over', 'in_service', 'lost'));