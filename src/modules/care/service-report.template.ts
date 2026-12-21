import { PdfWriter, type Rgb } from '../documents/pdf-writer.js';

/** Everything the visit report shows, gathered by ServiceReportDocument. */
export interface ServiceReportContent {
  title: string;
  projectName: string;
  /** Already formatted in the company's time zone. */
  visitedOn: string;
  kind: 'maintenance' | 'repair' | 'warranty';
  company: {
    name: string;
    contactPhone: string | null;
    contactEmail: string | null;
    accent?: Rgb;
    logo?: { bytes: Uint8Array; contentType: string };
  };
  client: { name: string; address: string | null } | null;
  planName: string | null;
  nextVisitDueOn: string | null;
  summary: string | null;
  checklist: Array<{ title: string; done: boolean; note: string | null }>;
  work: Array<{ asset: string | null; action: string; notes: string | null }>;
  /** Warranty claims opened on the visit. */
  claims: Array<{ asset: string; issue: string; inWarranty: boolean }>;
}

const ACTION_WORDS: Record<string, string> = {
  checked: 'Checked',
  cleaned: 'Cleaned',
  adjusted: 'Adjusted',
  lamp_replaced: 'Lamp replaced',
  repaired: 'Repaired',
  replaced: 'Replaced',
  removed: 'Removed',
  added: 'Added',
  other: 'Other',
};

const KIND_WORDS = {
  maintenance: 'Maintenance visit',
  repair: 'Repair visit',
  warranty: 'Warranty visit',
} as const;

/** What the client gets after a service visit: what was checked, what was done, what's next. */
export async function renderServiceReport(
  content: ServiceReportContent,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const pdf = await PdfWriter.create({
    title: content.title,
    footer: `${content.company.name}  ·  ${content.title}`,
    accent: content.company.accent,
  });

  if (content.company.logo) {
    const logo = await pdf.embedImage(content.company.logo.bytes, content.company.logo.contentType);

    if (logo) {
      pdf.imageTopRight(logo, 140, 56);
    }
  }

  pdf.title(KIND_WORDS[content.kind]);
  pdf.paragraph(`${content.company.name} for ${content.projectName}`, { quiet: true });
  pdf.space(6);
  pdf.fields([
    ['Client', content.client?.name],
    ['Address', content.client?.address],
    ['Visited', content.visitedOn],
    ['Service plan', content.planName],
    ['Next visit due', content.nextVisitDueOn],
  ]);

  if (content.summary) {
    pdf.heading('What we found and did');
    pdf.paragraph(content.summary);
  }

  if (content.checklist.length > 0) {
    pdf.heading('Checklist');
    pdf.table(
      ['', 'Step', 'Note'],
      content.checklist.map((step) => [
        step.done ? 'Done' : 'Not done',
        step.title,
        step.note ?? '',
      ]),
      [0.14, 0.5, 0.36],
    );
  }

  if (content.work.length > 0) {
    pdf.heading('Work on your fixtures');
    pdf.table(
      ['Fixture', 'Work', 'Notes'],
      content.work.map((item) => [
        item.asset ?? 'Whole system',
        ACTION_WORDS[item.action] ?? item.action,
        item.notes ?? '',
      ]),
      [0.36, 0.2, 0.44],
    );
  }

  if (content.claims.length > 0) {
    pdf.heading('Warranty');

    for (const claim of content.claims) {
      pdf.paragraph(
        `•  ${claim.asset}: ${claim.issue} (${claim.inWarranty ? 'under warranty' : 'out of warranty'})`,
      );
    }
  }

  pdf.heading('Questions');
  pdf.fields([
    ['Company', content.company.name],
    ['Phone', content.company.contactPhone],
    ['Email', content.company.contactEmail],
  ]);

  return pdf.save();
}
