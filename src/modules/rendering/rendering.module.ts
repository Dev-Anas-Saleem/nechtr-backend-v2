import { Module } from '@nestjs/common';

import { AiPermissionsModule } from '../ai-permissions/ai-permissions.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { DesignModule } from '../design/design.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { RenderHandler } from './render.handler.js';
import { RendersController } from './renders.controller.js';
import { RendersService } from './renders.service.js';
import { ReplicateClient } from './replicate.client.js';

/** Night renders: API routes to request and read them. */
@Module({
  imports: [
    AiPermissionsModule,
    AuditModule,
    JobsModule,
    ProjectsModule,
    MediaModule,
    DesignModule,
    BillingModule,
  ],
  controllers: [RendersController],
  providers: [RendersService, ReplicateClient],
  exports: [RendersService, ReplicateClient],
})
export class RenderingModule {}

/** Night renders, worker side: the render.generate job handler. */
@Module({
  imports: [AiPermissionsModule, AuditModule, MediaModule, RenderingModule],
  providers: [RenderHandler],
})
export class RenderingWorkerModule {}
