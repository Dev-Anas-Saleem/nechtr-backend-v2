import { PdfWriter, type Rgb } from '../documents/pdf-writer.js';
import { formatMoney } from '../proposals/money.js';

/** Everything the invoice PDF shows, gathered by InvoiceDocument. */
export interface InvoiceContent {
  number: number;
  title: string;
  currency: string;
  /** Already formatted in the company's time zone. */
  issuedOn: string;
  dueOn: string | null;
  notes: string | null;
  company: {
    name: string;
    contactEmail: string | null;
    contactPhone: string | null;
    website: string | null;
    address: string | null;
    accent?: Rgb;
    logo?: { bytes: Uint8Array; contentType: string };
  };
  client: { name: string; address: string | null; email: string | null } | null;
  lines: { description: string; quantity: number; unitPriceCents: number; amountCents: number }[];
  subtotalCents: number;
  taxRatePercent: number;
  taxCents: number;
  totalCents: number;
  /** Payments made before the PDF was made (usually none). */
  paidCents: number;
  canPayOnline: boolean;
}

/** The invoice a client gets: who bills whom, what for, what is owed and how to pay. */
export async function renderInvoice(
  content: InvoiceContent,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const money = (cents: number) => formatMoney(cents, content.currency);
  const pdf = await PdfWriter.create({
    title: `Invoice ${content.number}`,
    footer: `${content.company.name}  ·  Invoice ${content.number}`,
    accent: content.company.accent,
  });

  if (content.company.logo) {
    const logo = await pdf.embedImage(content.company.logo.bytes, content.company.logo.contentType);

    if (logo) {
      pdf.imageTopRight(logo, 140, 56);
    }
  }

  pdf.title(`Invoice ${content.number}`);
  pdf.paragraph(content.title, { quiet: true });
  pdf.space(6);
  pdf.fields([
    ['From', content.company.name],
    ['Issued', content.issuedOn],
    ['Due', content.dueOn ?? 'On receipt'],
  ]);

  if (content.client) {
    pdf.heading('Bill to');
    pdf.fields([
      ['Name', content.client.name],
      ['Property', content.client.address],
      ['Email', content.client.email],
    ]);
  }

  pdf.heading('Details');
  pdf.table(
    ['Description', 'Qty', 'Price', 'Amount'],
    content.lines.map((line) => [
      line.description,
      String(line.quantity),
      money(line.unitPriceCents),
      money(line.amountCents),
    ]),
    [0.55, 0.1, 0.17, 0.18],
  );

  const balance = content.totalCents - content.paidCents;

  pdf.fields([
    ['Subtotal', money(content.subtotalCents)],
    [
      'Tax',
      content.taxCents > 0 ? `${money(content.taxCents)} (${content.taxRatePercent}%)` : null,
    ],
    ['Total', money(content.totalCents)],
    ['Paid', content.paidCents > 0 ? `-${money(content.paidCents)}` : null],
    ['Amount due', money(balance)],
  ]);

  if (content.notes) {
    pdf.heading('Notes');
    pdf.paragraph(content.notes);
  }

  pdf.heading('How to pay');
  pdf.paragraph(
    content.canPayOnline
      ? `Open the link ${content.company.name} sent you and pay by card or bank transfer. You can also pay ${content.company.name} directly by check.`
      : `Pay ${content.company.name} directly; contact them below for how.`,
  );

  pdf.heading(`About ${content.company.name}`);
  pdf.fields([
    ['Phone', content.company.contactPhone],
    ['Email', content.company.contactEmail],
    ['Website', content.company.website],
    ['Address', content.company.address],
  ]);

  return pdf.save();
}
