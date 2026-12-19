import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SiteSurveysController } from './site-surveys.controller.js';
import { SiteSurveysService } from './site-surveys.service.js';
import { SurveyItemsService } from './survey-items.service.js';
import { WiringController } from './wiring.controller.js';
import { WiringService } from './wiring.service.js';

/**
 * The site survey: what the contractor measures and checks on the visit, and the transformers
 * and wire runs the voltage-drop check works from.
 */
@Module({
  imports: [AuditModule, CatalogModule, JobsModule, MediaModule, ProjectsModule],
  controllers: [SiteSurveysController, WiringController],
  providers: [SiteSurveysService, SurveyItemsService, WiringService],
  exports: [SiteSurveysService],
})
export class SiteModule {}
