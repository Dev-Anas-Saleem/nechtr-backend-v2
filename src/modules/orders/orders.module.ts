import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { BomModule } from '../bom/bom.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { MediaModule } from '../media/media.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { ProposalsModule } from '../proposals/proposals.module.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { PurchaseOrderDocument } from './purchase-order.document.js';
import { PurchaseOrdersController } from './purchase-orders.controller.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

/**
 * Supplier orders (multi-brand ordering): drafts from the signed option's BOM split over the
 * company's suppliers, sent by email once the deposit is in, confirmed and received.
 */
@Module({
  imports: [
    AuditModule,
    JobsModule,
    CatalogModule,
    CompaniesModule,
    CustomersModule,
    ProjectsModule,
    ProposalsModule,
    BomModule,
    SuppliersModule,
    DocumentsModule,
    NotificationsModule,
    PaymentsModule,
  ],
  controllers: [PurchaseOrdersController],
  providers: [PurchaseOrdersService],
  exports: [PurchaseOrdersService],
})
export class OrdersModule {}

/** Orders, worker side: the purchase order PDF template. */
@Module({
  imports: [OrdersModule, CompaniesModule, MediaModule, ProjectsModule, SuppliersModule],
  providers: [PurchaseOrderDocument],
})
export class OrdersWorkerModule {}
