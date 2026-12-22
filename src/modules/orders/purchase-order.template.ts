import { PdfWriter, type Rgb } from '../documents/pdf-writer.js';
import { formatMoney } from '../proposals/money.js';

/** Everything the purchase order PDF shows, gathered by PurchaseOrderDocument. */
export interface PurchaseOrderContent {
  number: number;
  currency: string;
  /** Already formatted in the company's time zone. */
  sentOn: string;
  neededBy: string | null;
  /** Null for a shop stock order. */
  projectName: string | null;
  shipTo: string | null;
  accountNumber: string | null;
  notes: string | null;
  company: {
    name: string;
    contactEmail: string | null;
    contactPhone: string | null;
    address: string | null;
    accent?: Rgb;
    logo?: { bytes: Uint8Array; contentType: string };
  };
  supplier: { name: string; orderEmail: string | null; phone: string | null };
  lines: Array<{
    sku: string | null;
    description: string;
    quantity: number;
    unit: string;
    unitPriceCents: number | null;
    totalCents: number | null;
  }>;
  subtotalCents: number;
}

/** The order a supplier fills: who orders what, at what price, delivered where and by when. */
export async function renderPurchaseOrder(
  content: PurchaseOrderContent,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const money = (cents: number | null) =>
    cents === null ? 'Quote' : formatMoney(cents, content.currency);
  const pdf = await PdfWriter.create({
    title: `Purchase order ${content.number}`,
    footer: `${content.company.name}  ·  Purchase order ${content.number}`,
    accent: content.company.accent,
  });

  if (content.company.logo) {
    const logo = await pdf.embedImage(content.company.logo.bytes, content.company.logo.contentType);

    if (logo) {
      pdf.imageTopRight(logo, 140, 56);
    }
  }

  pdf.title(`Purchase order ${content.number}`);
  pdf.paragraph(`${content.company.name} for ${content.projectName ?? 'shop stock'}`, {
    quiet: true,
  });
  pdf.space(6);
  pdf.fields([
    ['Date', content.sentOn],
    ['To', content.supplier.name],
    ['Account', content.accountNumber],
    ['Ship to', content.shipTo],
    ['Needed by', content.neededBy],
  ]);

  pdf.heading('Items');
  pdf.table(
    ['Qty', 'Part', 'Item', 'Unit price', 'Total'],
    content.lines.map((line) => [
      line.unit === 'ft' ? `${line.quantity} ft` : String(line.quantity),
      line.sku ?? '',
      line.description,
      money(line.unitPriceCents),
      money(line.totalCents),
    ]),
    [0.1, 0.16, 0.44, 0.15, 0.15],
  );

  const unpriced = content.lines.filter((line) => line.unitPriceCents === null).length;

  pdf.fields([
    ['Subtotal', money(content.subtotalCents)],
    [
      'Not priced',
      unpriced > 0 ? `${unpriced} line${unpriced === 1 ? '' : 's'}, please quote` : null,
    ],
  ]);

  if (content.notes) {
    pdf.heading('Notes');
    pdf.paragraph(content.notes);
  }

  pdf.heading(`Questions about this order`);
  pdf.fields([
    ['Company', content.company.name],
    ['Phone', content.company.contactPhone],
    ['Email', content.company.contactEmail],
    ['Address', content.company.address],
  ]);

  return pdf.save();
}
