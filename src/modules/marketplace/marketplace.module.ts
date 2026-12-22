import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { CartService } from './cart.service.js';
import { MarketplaceItemsService } from './marketplace-items.service.js';
import { MarketplaceController } from './marketplace.controller.js';

/**
 * The marketplace (roadmap phase 9b): every brand and supplier in one search with prices side by
 * side, and a cart that checks out into one purchase order per supplier.
 */
@Module({
  imports: [AuditModule, CatalogModule, CompaniesModule, OrdersModule, SuppliersModule],
  controllers: [MarketplaceController],
  providers: [MarketplaceItemsService, CartService],
})
export class MarketplaceModule {}
