import { Module } from '@nestjs/common';

import { CoreModule } from './core.module.js';
import { JobsWorkerModule } from './modules/jobs/jobs-worker.module.js';
import { RenderingWorkerModule } from './modules/rendering/rendering.module.js';

/** The worker process: no HTTP server, runs queued jobs, the outbox relay and the sweeper. */
@Module({
  imports: [CoreModule, JobsWorkerModule, RenderingWorkerModule],
})
export class WorkerModule {}
