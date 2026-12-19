import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { MediaModule } from '../media/media.module.js';
import { CompaniesController } from './companies.controller.js';
import { CompaniesService } from './companies.service.js';
import { CompanySettingsService } from './company-settings.service.js';

/** Companies (tenants), memberships, settings and branding (feature 1). */
@Module({
  imports: [AuditModule, MediaModule],
  controllers: [CompaniesController],
  providers: [CompaniesService, CompanySettingsService],
  exports: [CompaniesService, CompanySettingsService],
})
export class CompaniesModule {}
