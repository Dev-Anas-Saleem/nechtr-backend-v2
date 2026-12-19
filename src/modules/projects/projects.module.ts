import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';
import { ScenesController } from './scenes.controller.js';
import { ScenesService } from './scenes.service.js';

/** Projects (one per client property) and their scenes (views of the property). */
@Module({
  imports: [AuditModule, CustomersModule, JobsModule],
  controllers: [ProjectsController, ScenesController],
  providers: [ProjectsService, ScenesService],
  exports: [ProjectsService, ScenesService],
})
export class ProjectsModule {}
