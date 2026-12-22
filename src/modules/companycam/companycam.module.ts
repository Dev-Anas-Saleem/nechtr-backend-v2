import { Module } from '@nestjs/common';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { AuditModule } from '../audit/audit.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { CompanyCamApi } from './api/companycam-api.js';
import { FakeCompanyCamApi } from './api/fake-companycam-api.js';
import { HttpCompanyCamApi } from './api/http-companycam-api.js';
import { CompanyCamConnectionsService } from './companycam-connections.service.js';
import { CompanyCamLinksService } from './companycam-links.service.js';
import { CompanyCamScanner } from './companycam-scanner.js';
import { CompanyCamSyncHandler } from './companycam-sync.handler.js';
import { CompanyCamWebhookController } from './companycam-webhook.controller.js';
import { CompanyCamWebhookService } from './companycam-webhook.service.js';
import { CompanyCamController } from './companycam.controller.js';

/** CompanyCam: a contractor's job photos come into their Nechtr projects as site photos. */
@Module({
  imports: [AuditModule, JobsModule, ProjectsModule],
  controllers: [CompanyCamController, CompanyCamWebhookController],
  providers: [
    {
      provide: CompanyCamApi,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.COMPANYCAM_PROVIDER === 'fake' ? new FakeCompanyCamApi() : new HttpCompanyCamApi(env),
    },
    CompanyCamConnectionsService,
    CompanyCamLinksService,
    CompanyCamWebhookService,
  ],
  exports: [CompanyCamApi, CompanyCamConnectionsService],
})
export class CompanyCamModule {}

/** Worker side: the photo sync and the regular check. */
@Module({
  imports: [CompanyCamModule, AuditModule, MediaModule, ProjectsModule],
  providers: [CompanyCamSyncHandler, CompanyCamScanner],
})
export class CompanyCamWorkerModule {}
