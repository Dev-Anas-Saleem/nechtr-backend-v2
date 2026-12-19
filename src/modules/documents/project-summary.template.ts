import { PdfWriter, type Rgb } from './pdf-writer.js';

/** Everything the project summary shows, gathered by DocumentContentBuilder. */
export interface ProjectSummaryContent {
  title: string;
  /** Already formatted in the company's time zone. */
  preparedOn: string;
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
    email: string | null;
    phone: string | null;
    address: string | null;
  } | null;
  project: { name: string; stage: string; notes: string | null };
  scenes: {
    name: string;
    notes: string | null;
    fixtures: { label: string | null; name: string; brand: string; model: string }[];
  }[];
  warrantyTerms: string | null;
}

const STAGE_WORDS: Record<string, string> = {
  lead: 'Lead',
  design: 'In design',
  proposed: 'Proposed',
  won: 'Won',
  ordered: 'Parts ordered',
  installed: 'Installed',
  handed_over: 'Handed over',
  in_service: 'In service',
  lost: 'Closed',
};

/**
 * The lighting design summary a contractor sends a homeowner: who, where, each view of the
 * property with the fixtures in it, and a fixture count for the whole job. No prices yet;
 * proposals (phase 5) add them.
 */
export async function renderProjectSummary(
  content: ProjectSummaryContent,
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

  pdf.title(content.title);
  pdf.paragraph(`Prepared by ${content.company.name} on ${content.preparedOn}`, { quiet: true });
  pdf.space(6);

  pdf.heading('Client');

  if (content.client) {
    pdf.fields([
      ['Name', content.client.name],
      ['Property', content.client.address],
      ['Email', content.client.email],
      ['Phone', content.client.phone],
    ]);
  } else {
    pdf.paragraph('No client chosen yet.', { quiet: true });
  }

  pdf.heading('Project');
  pdf.fields([
    ['Name', content.project.name],
    ['Status', STAGE_WORDS[content.project.stage] ?? content.project.stage],
    ['Notes', content.project.notes],
  ]);

  const totals = new Map<string, { name: string; brand: string; model: string; count: number }>();

  for (const scene of content.scenes) {
    pdf.heading(scene.name);

    if (scene.notes) {
      pdf.paragraph(scene.notes, { quiet: true });
    }

    if (scene.fixtures.length === 0) {
      pdf.paragraph('No fixtures placed in this view yet.', { quiet: true });
      continue;
    }

    pdf.table(
      ['#', 'Where', 'Fixture', 'Brand and model'],
      scene.fixtures.map((fixture, index) => [
        String(index + 1),
        fixture.label ?? '',
        fixture.name,
        `${fixture.brand} ${fixture.model}`,
      ]),
      [0.06, 0.3, 0.32, 0.32],
    );

    for (const fixture of scene.fixtures) {
      const key = `${fixture.brand}|${fixture.model}`;
      const total = totals.get(key) ?? { ...fixture, count: 0 };

      total.count++;
      totals.set(key, total);
    }
  }

  if (totals.size > 0) {
    pdf.heading('Fixtures in this design');
    pdf.table(
      ['Fixture', 'Brand and model', 'Quantity'],
      [...totals.values()]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .map((total) => [total.name, `${total.brand} ${total.model}`, String(total.count)]),
      [0.44, 0.4, 0.16],
    );
  }

  if (content.warrantyTerms) {
    pdf.heading('Warranty');
    pdf.paragraph(content.warrantyTerms);
  }

  pdf.heading(`About ${content.company.name}`);
  pdf.fields([
    ['Phone', content.company.contactPhone],
    ['Email', content.company.contactEmail],
    ['Website', content.company.website],
    ['Address', content.company.address],
  ]);

  return pdf.save();
}
