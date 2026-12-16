import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { MediaController } from './media.controller.js';
import { MediaService } from './media.service.js';
import { ObjectStorage } from './object-storage.js';
import { S3ObjectStorage } from './s3-object-storage.js';

/** Site photos and renders in S3, uploaded and downloaded with presigned URLs. */
@Module({
  imports: [AuditModule, ProjectsModule],
  controllers: [MediaController],
  providers: [MediaService, { provide: ObjectStorage, useClass: S3ObjectStorage }],
  exports: [MediaService, ObjectStorage],
})
export class MediaModule {}
