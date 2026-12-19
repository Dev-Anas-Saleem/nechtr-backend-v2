import { PdfWriter, type Rgb } from '../documents/pdf-writer.js';
import { formatMoney } from './money.js';

/** Everything the proposal PDF shows, gathered by ProposalDocument. */
export interface ProposalContent {
  title: string;
  number: number;
  currency: string;
  /** Already formatted in the company's time zone. */
  preparedOn: string;
  validUntil: string;
  intro: string | null;
  terms: string | null;
  warrantyTerms: string | null;
  company: {
    name: string;
    contactEmail: string | null;
    contactPhone: string | null;
    website: string | null;
    address: string | null;
    accent?: Rgb;
    logo?: { bytes: Uint8Array; contentType: string };
  };
  client: {
    name: string;
    address: string | null;
    email: string | null;
    phone: string | null;
  } | null;
  options: {
    name: string;
    description: string | null;
    recommended: boolean;
    items: { name: string; detail: string | null; quantity: number; unit: string }[];
    price: {
      materialsCents: number;
      laborCents: number;
      discountCents: number;
      taxCents: number;
      totalCents: number;
      depositCents: number;
    };
  }[];
}

/**
 * The proposal a client reviews and signs: each option with what is in it and its price, then
 * the terms. Never shows the contractor's cost or markup: materials are shown at the client price.
 */
export async function renderProposal(
  content: ProposalContent,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const money = (cents: number) => formatMoney(cents, content.currency);
  const pdf = await PdfWriter.create({
    title: content.title,
    footer: `${content.company.name}  ·  Proposal ${content.number}`,
    accent: content.company.accent,
  });

  if (content.company.logo) {
    const logo = await pdf.embedImage(content.company.logo.bytes, content.company.logo.contentType);

    if (logo) {
      pdf.imageTopRight(logo, 140, 56);
    }
  }

  pdf.title(content.title);
  pdf.paragraph(
    `Proposal ${content.number}, prepared by ${content.company.name} on ${content.preparedOn}. Valid until ${content.validUntil}.`,
    { quiet: true },
  );
  pdf.space(6);

  if (content.client) {
    pdf.heading('Prepared for');
    pdf.fields([
      ['Name', content.client.name],
      ['Property', content.client.address],
      ['Email', content.client.email],
      ['Phone', content.client.phone],
    ]);
  }

  if (content.intro) {
    pdf.space(4);
    pdf.paragraph(content.intro);
  }

  if (content.options.length > 1) {
    pdf.heading('Your options at a glance');
    pdf.table(
      ['Option', 'Total', 'Deposit to start'],
      content.options.map((option) => [
        option.recommended ? `${option.name} (recommended)` : option.name,
        money(option.price.totalCents),
        money(option.price.depositCents),
      ]),
      [0.5, 0.25, 0.25],
    );
  }

  for (const option of content.options) {
    pdf.heading(option.recommended ? `${option.name}  ·  Recommended` : option.name);

    if (option.description) {
      pdf.paragraph(option.description);
    }

    if (option.items.length > 0) {
      pdf.table(
        ['What is included', 'Quantity'],
        option.items.map((item) => [
          item.detail ? `${item.name} (${item.detail})` : item.name,
          item.unit === 'ft' ? `${item.quantity} ft` : String(item.quantity),
        ]),
        [0.8, 0.2],
      );
    }

    pdf.fields([
      ['Fixtures and parts', money(option.price.materialsCents)],
      ['Installation', option.price.laborCents > 0 ? money(option.price.laborCents) : null],
      ['Discount', option.price.discountCents > 0 ? `-${money(option.price.discountCents)}` : null],
      ['Tax', option.price.taxCents > 0 ? money(option.price.taxCents) : null],
      ['Total', money(option.price.totalCents)],
      ['Deposit to start', option.price.depositCents > 0 ? money(option.price.depositCents) : null],
    ]);
  }

  if (content.terms) {
    pdf.heading('Terms');
    pdf.paragraph(content.terms);
  }

  if (content.warrantyTerms) {
    pdf.heading('Warranty');
    pdf.paragraph(content.warrantyTerms);
  }

  pdf.heading('How to accept');
  pdf.paragraph(
    `Open the link ${content.company.name} sent you, choose the option you want and sign online. You will get a signed copy right away.`,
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
