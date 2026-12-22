import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { RenderingModule } from '../rendering/rendering.module.js';
import { VideosModule } from '../videos/videos.module.js';
import {
  AdminContentReportsController,
  ContentReportsController,
} from './content-reports.controller.js';
import { ContentReportsService } from './content-reports.service.js';

/** Reporting AI renders and videos, and the staff queue that reviews them. */
@Module({
  imports: [AuditModule, JobsModule, MediaModule, RenderingModule, VideosModule],
  controllers: [ContentReportsController, AdminContentReportsController],
  providers: [ContentReportsService],
})
export class ContentReportsModule {}
