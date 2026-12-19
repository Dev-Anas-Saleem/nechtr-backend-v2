import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SiteSurveysController } from './site-surveys.controller.js';
import { SiteSurveysService } from './site-surveys.service.js';
import { SurveyItemsService } from './survey-items.service.js';

/** The site survey: what the contractor measures and checks on the visit. */
@Module({
  imports: [AuditModule, JobsModule, MediaModule, ProjectsModule],
  controllers: [SiteSurveysController],
  providers: [SiteSurveysService, SurveyItemsService],
  exports: [SiteSurveysService, SurveyItemsService],
})
export class SiteModule {}
