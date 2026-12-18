import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { AccessoriesService } from './accessories.service.js';
import { CatalogAdminController } from './catalog-admin.controller.js';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';

/** The curated catalog: brands, fixtures with their specs, and accessories. */
@Module({
  imports: [AuditModule],
  controllers: [CatalogController, CatalogAdminController],
  providers: [CatalogService, AccessoriesService],
  exports: [CatalogService, AccessoriesService],
})
export class CatalogModule {}
