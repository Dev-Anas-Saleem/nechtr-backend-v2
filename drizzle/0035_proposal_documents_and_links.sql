ALTER TABLE "documents" DROP CONSTRAINT "documents_kind_check";--> statement-breakpoint
ALTER TABLE "client_links" DROP CONSTRAINT "client_links_purpose_check";--> statement-breakpoint
ALTER TABLE "client_links" DROP CONSTRAINT "client_links_target_check";--> statement-breakpoint
ALTER TABLE "client_links" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
ALTER TABLE "client_links" ADD CONSTRAINT "client_links_proposal_fk" FOREIGN KEY ("company_id","proposal_id") REFERENCES "public"."proposals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "client_links_proposal_idx" ON "client_links" USING btree ("proposal_id");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_kind_check" CHECK ("documents"."kind" IN ('project_summary', 'proposal', 'signed_proposal'));--> statement-breakpoint
ALTER TABLE "client_links" ADD CONSTRAINT "client_links_purpose_check" CHECK ("client_links"."purpose" IN ('document', 'proposal'));--> statement-breakpoint
ALTER TABLE "client_links" ADD CONSTRAINT "client_links_target_check" CHECK (("client_links"."purpose" <> 'document' OR "client_links"."document_id" IS NOT NULL) AND ("client_links"."purpose" <> 'proposal' OR "client_links"."proposal_id" IS NOT NULL));