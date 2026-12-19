import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';
import { PropertiesController } from './properties.controller.js';
import { PropertiesService } from './properties.service.js';

/** Clients (homeowners) and their properties. Projects point at a property. */
@Module({
  imports: [AuditModule, JobsModule],
  controllers: [CustomersController, PropertiesController],
  providers: [CustomersService, PropertiesService],
  exports: [CustomersService, PropertiesService],
})
export class CustomersModule {}
