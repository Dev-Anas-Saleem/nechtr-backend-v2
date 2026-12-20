import { Module } from '@nestjs/common';

import { CoreModule } from './core.module.js';
import { BomWorkerModule } from './modules/bom/bom.module.js';
import { DocumentsWorkerModule } from './modules/documents/documents.module.js';
import { JobsWorkerModule } from './modules/jobs/jobs-worker.module.js';
import { NotificationsWorkerModule } from './modules/notifications/notifications.module.js';
import { PlanWorkerModule } from './modules/plan/plan.module.js';
import { ProposalsWorkerModule } from './modules/proposals/proposals.module.js';
import { RenderingWorkerModule } from './modules/rendering/rendering.module.js';

/** The worker process: no HTTP server, runs queued jobs, the outbox relay and the sweeper. */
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
  ],
})
export class WorkerModule {}
