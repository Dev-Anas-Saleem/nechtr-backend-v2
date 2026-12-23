import { Module } from '@nestjs/common';

import { AiPermissionsModule } from '../ai-permissions/ai-permissions.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { RenderingModule } from '../rendering/rendering.module.js';
import { HeyGenClient } from './heygen.client.js';
import { VideoPresentersService } from './video-presenters.service.js';
import { VideoHandler } from './video.handler.js';
import { VideoPresentersController, VideosController } from './videos.controller.js';
import { VideosService } from './videos.service.js';

/** Design videos and the company's AI avatars: API routes. */
@Module({
  imports: [
    AiPermissionsModule,
    AuditModule,
    JobsModule,
    ProjectsModule,
    CustomersModule,
    CompaniesModule,
    MediaModule,
    RenderingModule,
    BillingModule,
  ],
  controllers: [VideosController, VideoPresentersController],
  providers: [VideosService, VideoPresentersService, HeyGenClient],
  exports: [VideosService, HeyGenClient],
})
export class VideosModule {}

/** Design videos, worker side: the video.generate job handler. */
@Module({
  imports: [AiPermissionsModule, AuditModule, MediaModule, RenderingModule, VideosModule],
  providers: [VideoHandler],
})
export class VideosWorkerModule {}
