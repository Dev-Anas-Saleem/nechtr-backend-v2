import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { DesignModule } from '../design/design.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { BomController } from './bom.controller.js';
import { BomsController } from './boms.controller.js';
import { BomsService } from './boms.service.js';
import { BundleRulesAdminController, BundleRulesController } from './bundle-rules.controller.js';
import { BundleRulesService } from './bundle-rules.service.js';
import { MatchingService } from './matching.service.js';
import { NicknamesService } from './nicknames.service.js';

/**
 * Bills of materials and Voice-to-BOM: company nicknames, matching phrases to catalog fixtures,
 * bundle rules that add accessories, project BOMs, and (next) spoken parts lists.
 */
@Module({
  imports: [AuditModule, CatalogModule, ProjectsModule, DesignModule],
  controllers: [BomController, BomsController, BundleRulesController, BundleRulesAdminController],
  providers: [NicknamesService, MatchingService, BundleRulesService, BomsService],
  exports: [NicknamesService, MatchingService, BundleRulesService, BomsService],
})
export class BomModule {}
