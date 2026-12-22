import { Module } from '@nestjs/common';

import { CoreModule } from './core.module.js';
import { AccountsWorkerModule } from './modules/accounts/accounts.module.js';
import { BomWorkerModule } from './modules/bom/bom.module.js';
import { CareWorkerModule } from './modules/care/care.module.js';
import { CompanyCamWorkerModule } from './modules/companycam/companycam.module.js';
import { ControlsWorkerModule } from './modules/controls/controls.module.js';
import { DocumentsWorkerModule } from './modules/documents/documents.module.js';
import { HandoversWorkerModule } from './modules/handovers/handovers.module.js';
import { JobsWorkerModule } from './modules/jobs/jobs-worker.module.js';
import { NotificationsWorkerModule } from './modules/notifications/notifications.module.js';
import { OrdersWorkerModule } from './modules/orders/orders.module.js';
import { PaymentsWorkerModule } from './modules/payments/payments.module.js';
import { PlanWorkerModule } from './modules/plan/plan.module.js';
import { ProposalsWorkerModule } from './modules/proposals/proposals.module.js';
import { RenderingWorkerModule } from './modules/rendering/rendering.module.js';
import { SchedulingWorkerModule } from './modules/scheduling/scheduling.module.js';
import { VideosWorkerModule } from './modules/videos/videos.module.js';
import { WebhooksWorkerModule } from './modules/webhooks/webhooks.module.js';

/**
 * The worker process: no HTTP server, runs queued jobs, the outbox relay, the sweeper and the
 * appointment reminder scan.
 */
@Module({
  imports: [
    CoreModule,
    JobsWorkerModule,
    RenderingWorkerModule,
    NotificationsWorkerModule,
    BomWorkerModule,
    DocumentsWorkerModule,
    ProposalsWorkerModule,
    PlanWorkerModule,
    SchedulingWorkerModule,
    VideosWorkerModule,
    PaymentsWorkerModule,
    OrdersWorkerModule,
    HandoversWorkerModule,
    CareWorkerModule,
    ControlsWorkerModule,
    CompanyCamWorkerModule,
    WebhooksWorkerModule,
    AccountsWorkerModule,
  ],
})
export class WorkerModule {}
