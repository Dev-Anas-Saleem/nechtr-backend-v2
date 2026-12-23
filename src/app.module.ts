import { Module } from '@nestjs/common';

import { CoreModule } from './core.module.js';
import { AccountsModule } from './modules/accounts/accounts.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { AiPermissionsModule } from './modules/ai-permissions/ai-permissions.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { BomModule } from './modules/bom/bom.module.js';
import { CareModule } from './modules/care/care.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ClientLinksModule } from './modules/client-links/client-links.module.js';
import { CompaniesModule } from './modules/companies/companies.module.js';
import { CompanyCamModule } from './modules/companycam/companycam.module.js';
import { ContentReportsModule } from './modules/content-reports/content-reports.module.js';
import { ControlsModule } from './modules/controls/controls.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { DesignModule } from './modules/design/design.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { HandoversModule } from './modules/handovers/handovers.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { InstallsModule } from './modules/installs/installs.module.js';
import { JobsModule } from './modules/jobs/jobs.module.js';
import { LeadsModule } from './modules/leads/leads.module.js';
import { MarketplaceModule } from './modules/marketplace/marketplace.module.js';
import { MediaModule } from './modules/media/media.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { PlanModule } from './modules/plan/plan.module.js';
import { ProjectsModule } from './modules/projects/projects.module.js';
import { ProposalsModule } from './modules/proposals/proposals.module.js';
import { RenderingModule } from './modules/rendering/rendering.module.js';
import { SchedulingModule } from './modules/scheduling/scheduling.module.js';
import { SiteModule } from './modules/site/site.module.js';
import { SuppliersModule } from './modules/suppliers/suppliers.module.js';
import { TeamModule } from './modules/team/team.module.js';
import { VideosModule } from './modules/videos/videos.module.js';
import { WebhooksModule } from './modules/webhooks/webhooks.module.js';

/**
 * The API process. Feature modules (projects, media, catalog, design, rendering, video, BOM,
 * suppliers, billing, notifications) are added here as each phase lands.
 */
@Module({
  imports: [
    CoreModule,
    HealthModule,
    IdentityModule,
    AccountsModule,
    AiPermissionsModule,
    CompaniesModule,
    TeamModule,
    AuditModule,
    JobsModule,
    AdminModule,
    CustomersModule,
    ProjectsModule,
    MediaModule,
    CatalogModule,
    DesignModule,
    RenderingModule,
    NotificationsModule,
    BomModule,
    SuppliersModule,
    DocumentsModule,
    ClientLinksModule,
    ProposalsModule,
    SiteModule,
    PlanModule,
    LeadsModule,
    SchedulingModule,
    VideosModule,
    BillingModule,
    PaymentsModule,
    OrdersModule,
    MarketplaceModule,
    InstallsModule,
    HandoversModule,
    CareModule,
    ControlsModule,
    CompanyCamModule,
    ContentReportsModule,
    WebhooksModule,
  ],
})
export class AppModule {}
