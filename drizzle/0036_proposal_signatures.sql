CREATE TABLE "proposal_signatures" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"client_link_id" uuid NOT NULL,
	"signer_name" text NOT NULL,
	"signer_email" text,
	"method" text NOT NULL,
	"signature_png" text,
	"consent_text" text NOT NULL,
	"document_id" uuid NOT NULL,
	"document_sha256" text NOT NULL,
	"option_name" text NOT NULL,
	"total_cents" integer NOT NULL,
	"deposit_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_signatures_proposal_key" UNIQUE("proposal_id"),
	CONSTRAINT "proposal_signatures_method_check" CHECK ("proposal_signatures"."method" IN ('typed', 'drawn')),
	CONSTRAINT "proposal_signatures_drawn_check" CHECK ("proposal_signatures"."method" <> 'drawn' OR "proposal_signatures"."signature_png" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "proposal_signatures" ADD CONSTRAINT "proposal_signatures_proposal_fk" FOREIGN KEY ("company_id","proposal_id") REFERENCES "public"."proposals"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_signatures" ADD CONSTRAINT "proposal_signatures_option_fk" FOREIGN KEY ("company_id","option_id") REFERENCES "public"."proposal_options"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_signatures" ADD CONSTRAINT "proposal_signatures_client_link_fk" FOREIGN KEY ("company_id","client_link_id") REFERENCES "public"."client_links"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_signatures" ADD CONSTRAINT "proposal_signatures_document_fk" FOREIGN KEY ("company_id","document_id") REFERENCES "public"."documents"("company_id","id") ON DELETE no action ON UPDATE no action;