CREATE TABLE "controller_commands" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"controller_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"job_id" uuid,
	"error" text,
	"requested_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "controller_commands_kind_check" CHECK ("controller_commands"."kind" IN ('set_zones', 'all_on', 'all_off', 'sync_schedules', 'refresh')),
	CONSTRAINT "controller_commands_status_check" CHECK ("controller_commands"."status" IN ('queued', 'succeeded', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "controller_schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"controller_id" uuid NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"days" smallint[] NOT NULL,
	"on_trigger" text NOT NULL,
	"on_time" text,
	"on_offset_minutes" integer DEFAULT 0 NOT NULL,
	"off_trigger" text NOT NULL,
	"off_time" text,
	"off_offset_minutes" integer DEFAULT 0 NOT NULL,
	"level" smallint DEFAULT 100 NOT NULL,
	"zone_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "controller_schedules_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "controller_schedules_trigger_check" CHECK ("controller_schedules"."on_trigger" IN ('time', 'sunset', 'sunrise') AND "controller_schedules"."off_trigger" IN ('time', 'sunset', 'sunrise')
        AND ("controller_schedules"."on_trigger" = 'time') = ("controller_schedules"."on_time" IS NOT NULL)
        AND ("controller_schedules"."off_trigger" = 'time') = ("controller_schedules"."off_time" IS NOT NULL)
        AND ("controller_schedules"."on_time" IS NULL OR "controller_schedules"."on_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
        AND ("controller_schedules"."off_time" IS NULL OR "controller_schedules"."off_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
        AND "controller_schedules"."on_offset_minutes" BETWEEN -240 AND 240 AND "controller_schedules"."off_offset_minutes" BETWEEN -240 AND 240),
	CONSTRAINT "controller_schedules_days_check" CHECK (cardinality("controller_schedules"."days") BETWEEN 1 AND 7 AND "controller_schedules"."days" <@ ARRAY[0,1,2,3,4,5,6]::smallint[]),
	CONSTRAINT "controller_schedules_level_check" CHECK ("controller_schedules"."level" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "controller_zones" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"controller_id" uuid NOT NULL,
	"channel" smallint NOT NULL,
	"name" text NOT NULL,
	"plan_zone_id" uuid,
	"dimmable" boolean DEFAULT false NOT NULL,
	"is_on" boolean,
	"level" smallint,
	"state_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "controller_zones_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "controller_zones_channel_key" UNIQUE("controller_id","channel"),
	CONSTRAINT "controller_zones_channel_check" CHECK ("controller_zones"."channel" BETWEEN 1 AND 64),
	CONSTRAINT "controller_zones_level_check" CHECK ("controller_zones"."level" IS NULL OR "controller_zones"."level" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "lighting_controllers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"company_id" uuid NOT NULL,
	"property_id" uuid NOT NULL,
	"project_id" uuid,
	"asset_id" uuid,
	"provider" text NOT NULL,
	"external_id" text NOT NULL,
	"serial_number" text NOT NULL,
	"name" text NOT NULL,
	"model" text,
	"firmware" text,
	"timezone" text NOT NULL,
	"status" text DEFAULT 'linked' NOT NULL,
	"connection" text DEFAULT 'unknown' NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"offline_since" timestamp with time zone,
	"schedule_sync" text DEFAULT 'none' NOT NULL,
	"schedule_sync_error" text,
	"schedules_synced_at" timestamp with time zone,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"unlinked_at" timestamp with time zone,
	"unlink_reason" text,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "lighting_controllers_company_id_key" UNIQUE("company_id","id"),
	CONSTRAINT "lighting_controllers_provider_check" CHECK ("lighting_controllers"."provider" ~ '^[a-z][a-z0-9_]{1,31}$'),
	CONSTRAINT "lighting_controllers_status_check" CHECK ("lighting_controllers"."status" IN ('linked', 'unlinked')),
	CONSTRAINT "lighting_controllers_connection_check" CHECK ("lighting_controllers"."connection" IN ('unknown', 'online', 'offline')),
	CONSTRAINT "lighting_controllers_sync_check" CHECK ("lighting_controllers"."schedule_sync" IN ('none', 'pending', 'synced', 'failed')),
	CONSTRAINT "lighting_controllers_unlinked_check" CHECK (("lighting_controllers"."status" = 'unlinked') = ("lighting_controllers"."unlinked_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "controller_commands" ADD CONSTRAINT "controller_commands_controller_fk" FOREIGN KEY ("company_id","controller_id") REFERENCES "public"."lighting_controllers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "controller_schedules" ADD CONSTRAINT "controller_schedules_controller_fk" FOREIGN KEY ("company_id","controller_id") REFERENCES "public"."lighting_controllers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "controller_zones" ADD CONSTRAINT "controller_zones_controller_fk" FOREIGN KEY ("company_id","controller_id") REFERENCES "public"."lighting_controllers"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lighting_controllers" ADD CONSTRAINT "lighting_controllers_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lighting_controllers" ADD CONSTRAINT "lighting_controllers_property_fk" FOREIGN KEY ("company_id","property_id") REFERENCES "public"."properties"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lighting_controllers" ADD CONSTRAINT "lighting_controllers_project_fk" FOREIGN KEY ("company_id","project_id") REFERENCES "public"."projects"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lighting_controllers" ADD CONSTRAINT "lighting_controllers_asset_fk" FOREIGN KEY ("company_id","asset_id") REFERENCES "public"."installed_assets"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "controller_commands_controller_idx" ON "controller_commands" USING btree ("controller_id","created_at");--> statement-breakpoint
CREATE INDEX "controller_schedules_controller_idx" ON "controller_schedules" USING btree ("controller_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "lighting_controllers_device_key" ON "lighting_controllers" USING btree ("provider","external_id") WHERE "lighting_controllers"."status" = 'linked';--> statement-breakpoint
CREATE INDEX "lighting_controllers_property_idx" ON "lighting_controllers" USING btree ("property_id","linked_at");--> statement-breakpoint
CREATE INDEX "lighting_controllers_check_idx" ON "lighting_controllers" USING btree ("last_checked_at") WHERE "lighting_controllers"."status" = 'linked';