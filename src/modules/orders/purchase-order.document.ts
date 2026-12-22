import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { purchaseOrders } from '../../database/schema/index.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from '../documents/document-template.js';
import type { DocumentRow } from '../documents/documents.service.js';
import { parseHexColor } from '../documents/pdf-writer.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { ObjectStorage } from '../media/object-storage.js';
import { ProjectsService } from '../projects/projects.service.js';
import { SuppliersService } from '../suppliers/suppliers.service.js';
import { renderPurchaseOrder } from './purchase-order.template.js';
import { PurchaseOrdersService } from './purchase-orders.service.js';

/** The printable order made when an order is sent. */
@Injectable()
@DocumentTemplateFor('purchase_order')
export class PurchaseOrderDocument implements DocumentTemplate {
  constructor(
    private readonly orders: PurchaseOrdersService,
    private readonly suppliers: SuppliersService,
    private readonly projects: ProjectsService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
  ) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    const content = await ctx.tenant(async (tx) => {
      const [order] = await tx
        .select()
        .from(purchaseOrders)
        .where(eq(purchaseOrders.documentId, document.id));

      if (!order?.sentAt) {
        throw new PermanentJobError(
          'order_not_found',
          `No sent purchase order has document ${document.id}`,
        );
      }

      const lines = await this.orders.linesOf(tx, order.id);
      const supplier = (await this.suppliers.findInTx(tx, [order.supplierId])).get(
        order.supplierId,
      )!;
      const project = order.projectId ? await this.projects.requireInTx(tx, order.projectId) : null;
      const company = await this.companies.getCurrent();
      const settings = await this.settings.getInTx(tx);
      const logo = settings.logoStorageKey ? await this.storage.get(settings.logoStorageKey) : null;
      const date = (at: Date) =>
        new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: settings.timezone }).format(
          at,
        );

      return {
        number: order.number,
        currency: order.currency,
        sentOn: date(order.sentAt),
        neededBy: order.neededBy ? date(new Date(`${order.neededBy}T12:00:00Z`)) : null,
        projectName: project?.name ?? null,
        shipTo: order.shipTo,
        accountNumber: order.accountNumber,
        notes: order.notes,
        company: {
          name: company.name,
          contactEmail: settings.contactEmail,
          contactPhone: settings.contactPhone,
          address: settings.address,
          accent: parseHexColor(company.branding.primaryColor),
          logo: logo ? { bytes: logo.body, contentType: logo.contentType } : undefined,
        },
        supplier: { name: supplier.name, orderEmail: supplier.orderEmail, phone: supplier.phone },
        lines: lines.map((line) => ({
          sku: line.sku,
          description: line.description,
          quantity: line.quantity,
          unit: line.unit,
          unitPriceCents: line.unitPriceCents,
          totalCents: line.totalCents,
        })),
        subtotalCents: order.subtotalCents,
      };
    });

    return renderPurchaseOrder(content);
  }
}
