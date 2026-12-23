import { Module } from '@nestjs/common';

import { AiPermissionsModule } from '../ai-permissions/ai-permissions.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { DesignModule } from '../design/design.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { SiteModule } from '../site/site.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { BomController } from './bom.controller.js';
import { BomsController } from './boms.controller.js';
import { BomsService } from './boms.service.js';
import { BundleRulesAdminController, BundleRulesController } from './bundle-rules.controller.js';
import { BundleRulesService } from './bundle-rules.service.js';
import { MatchingService } from './matching.service.js';
import { NicknamesService } from './nicknames.service.js';
import { transcriptParserProvider } from './transcript-parser.js';
import { VoiceParseHandler } from './voice-parse.handler.js';
import { VoiceController } from './voice.controller.js';
import { VoiceService } from './voice.service.js';

/**
 * Bills of materials and Voice-to-BOM: company nicknames, matching phrases to catalog fixtures,
 * bundle rules that add accessories, project BOMs, and spoken parts lists.
 */
@Module({
  imports: [
    AuditModule,
    CatalogModule,
    ProjectsModule,
    DesignModule,
    JobsModule,
    SuppliersModule,
    SiteModule,
  ],
  controllers: [
    BomController,
    BomsController,
    VoiceController,
    BundleRulesController,
    BundleRulesAdminController,
  ],
  providers: [NicknamesService, MatchingService, BundleRulesService, BomsService, VoiceService],
  exports: [NicknamesService, MatchingService, BundleRulesService, BomsService],
})
export class BomModule {}

/** Voice-to-BOM, worker side: the bom.voice_parse job handler. */
@Module({
  imports: [AiPermissionsModule, BomModule],
  providers: [transcriptParserProvider, VoiceParseHandler],
})
export class BomWorkerModule {}
