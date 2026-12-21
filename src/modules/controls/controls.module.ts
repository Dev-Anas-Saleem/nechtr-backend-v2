import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CareModule } from '../care/care.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { PlanModule } from '../plan/plan.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { CommandQueue } from './command-queue.js';
import { ControllerCommandHandler } from './controller-command.handler.js';
import { ControllerCommandsService } from './controller-commands.service.js';
import { ControllerSchedulesService } from './controller-schedules.service.js';
import { ControllerState } from './controller-state.js';
import { ControllerCheckHandler, ControllerStatusScanner } from './controller-status.js';
import { ControllersService } from './controllers.service.js';
import { ControlsController } from './controls.controller.js';
import { ControllerProviders } from './providers/controller-providers.js';

/**
 * Smart controls (roadmap phase 9a): clients' lighting controllers linked through their maker's
 * cloud, their zones and schedules, and remote control.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CareModule,
    CompaniesModule,
    CustomersModule,
    PlanModule,
    ProjectsModule,
  ],
  controllers: [ControlsController],
  providers: [
    ControllerProviders,
    CommandQueue,
    ControllersService,
    ControllerCommandsService,
    ControllerSchedulesService,
  ],
  exports: [ControllerProviders],
})
export class ControlsModule {}

/** Smart controls, worker side: sending commands, the status scan and its checks. */
@Module({
  imports: [ControlsModule, AuditModule, CustomersModule, JobsModule],
  providers: [
    ControllerState,
    ControllerCommandHandler,
    ControllerStatusScanner,
    ControllerCheckHandler,
  ],
})
export class ControlsWorkerModule {}
