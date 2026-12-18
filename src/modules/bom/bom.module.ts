import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { BomController } from './bom.controller.js';
import { MatchingService } from './matching.service.js';
import { NicknamesService } from './nicknames.service.js';

/**
 * Bills of materials and Voice-to-BOM: company nicknames, matching phrases to catalog fixtures,
 * and (in later steps) bundle rules, BOMs and spoken parts lists.
 */
@Module({
  imports: [AuditModule, CatalogModule],
  controllers: [BomController],
  providers: [NicknamesService, MatchingService],
  exports: [NicknamesService, MatchingService],
})
export class BomModule {}
