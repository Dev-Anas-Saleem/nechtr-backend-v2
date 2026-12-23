import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AiPermissionsController } from './ai-permissions.controller.js';
import { AiPermissionsService } from './ai-permissions.service.js';

/** Asking people before their data goes to outside AI services, and checking what they said. */
@Module({
  imports: [AuditModule],
  controllers: [AiPermissionsController],
  providers: [AiPermissionsService],
  exports: [AiPermissionsService],
})
export class AiPermissionsModule {}
