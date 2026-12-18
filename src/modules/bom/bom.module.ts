import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { BomController } from './bom.controller.js';
import { BundleRulesAdminController, BundleRulesController } from './bundle-rules.controller.js';
import { BundleRulesService } from './bundle-rules.service.js';
import { MatchingService } from './matching.service.js';
import { NicknamesService } from './nicknames.service.js';

/**
 * Bills of materials and Voice-to-BOM: company nicknames, matching phrases to catalog fixtures,
 * bundle rules that add accessories, and (in later steps) BOMs and spoken parts lists.
 */
@Module({
  imports: [AuditModule, CatalogModule],
  controllers: [BomController, BundleRulesController, BundleRulesAdminController],
  providers: [NicknamesService, MatchingService, BundleRulesService],
  exports: [NicknamesService, MatchingService, BundleRulesService],
})
export class BomModule {}
