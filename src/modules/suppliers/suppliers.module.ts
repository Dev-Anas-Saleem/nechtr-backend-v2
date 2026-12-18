import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SuppliersAdminController, SuppliersController } from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';

/** Suppliers, their price lists, and the suppliers each company buys from. */
@Module({
  imports: [AuditModule, CatalogModule],
  controllers: [SuppliersController, SuppliersAdminController],
  providers: [SuppliersService],
  exports: [SuppliersService],
})
export class SuppliersModule {}
