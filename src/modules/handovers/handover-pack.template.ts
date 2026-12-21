import { PDFDocument } from 'pdf-lib';

import { PdfWriter, type Rgb } from '../documents/pdf-writer.js';

/** Built in, for a company that has not written its own care guide. */
export const DEFAULT_CARE_GUIDE = [
  'Keep plants trimmed back from fixtures so the light reaches what it is meant to.',
  'Wipe lenses with a damp cloth once or twice a year; hard water and dust dim the light.',
  'Keep mulch and soil off in-ground fixtures and away from the top of path lights.',
  'Tell us before digging near the lights: low-voltage cable runs a few inches down.',
  'Change the clock on the timer when daylight saving time starts and ends, unless it is astronomical.',
  'If a light goes out, check the transformer and its outlet first, then call us.',
].join('\n');

/** Everything the handover pack shows, gathered by HandoverPackDocument. */
export interface HandoverPackContent {
  projectName: string;
  /** Already formatted in the company's time zone. */
  completedOn: string;
  company: {
    name: string;
    contactPhone: string | null;
    contactEmail: string | null;
    accent?: Rgb;
    logo?: { bytes: Uint8Array; contentType: string };
  };
  client: { name: string; address: string | null } | null;
  installedOn: string | null;
  fixtures: Array<{
    number: number;
    name: string;
    label: string | null;
    aimDeg: number | null;
    beamDeg: number | null;
    brightnessPct: number | null;
    lamp: string | null;
    colorTempK: number | null;
  }>;
  controls: Array<{ name: string; setting: string }>;
  warrantyTerms: string | null;
  careGuide: string;
  followUps: string[];
  notes: string | null;
  photos: Array<{ bytes: Uint8Array; contentType: string; caption: string }>;
  signoff: {
    signerName: string;
    signedOn: string;
    signaturePng: Uint8Array | null;
    consentText: string;
    summarySha256: string;
  };
  /** The as-built lighting plan PDF, appended after the pack's own pages. */
  planPdf: Uint8Array | null;
}

/**
 * What the client keeps after the walkthrough: the fixtures and how each is set, the timer and
 * zone settings, warranty and care, follow-ups, photos, their sign-off, then the as-built plan.
 */
export async function renderHandoverPack(
  content: HandoverPackContent,
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  const title = `Lighting handover: ${content.projectName}`;
  const pdf = await PdfWriter.create({
    title,
    footer: `${content.company.name}  ·  ${title}`,
    accent: content.company.accent,
  });

  if (content.company.logo) {
    const logo = await pdf.embedImage(content.company.logo.bytes, content.company.logo.contentType);

    if (logo) {
      pdf.imageTopRight(logo, 140, 56);
    }
  }

  pdf.title('Your lighting handover');
  pdf.paragraph(`${content.company.name} for ${content.projectName}`, { quiet: true });
  pdf.space(6);
  pdf.fields([
    ['Client', content.client?.name],
    ['Address', content.client?.address],
    ['Installed', content.installedOn],
    ['Handed over', content.completedOn],
  ]);

  pdf.heading('Your fixtures');

  if (content.fixtures.length === 0) {
    pdf.paragraph('No lighting plan was drawn for this project.', { quiet: true });
  } else {
    pdf.table(
      ['#', 'Fixture', 'Where', 'Aim', 'Beam', 'Level', 'Lamp'],
      content.fixtures.map((fixture) => [
        String(fixture.number),
        fixture.name,
        fixture.label ?? '',
        fixture.aimDeg === null ? '' : `${fixture.aimDeg}°`,
        fixture.beamDeg === null ? '' : `${fixture.beamDeg}°`,
        fixture.brightnessPct === null ? '' : `${fixture.brightnessPct}%`,
        [fixture.lamp, fixture.colorTempK ? `${fixture.colorTempK} K` : null]
          .filter(Boolean)
          .join(', '),
      ]),
      [0.06, 0.28, 0.2, 0.08, 0.08, 0.08, 0.22],
    );
  }

  pdf.heading('Timer and zone settings');

  if (content.controls.length === 0) {
    pdf.paragraph('Ask us if you want the schedule changed.', { quiet: true });
  } else {
    pdf.fields(content.controls.map((control) => [control.name, control.setting]));
  }

  pdf.heading('Warranty');
  pdf.paragraph(
    content.warrantyTerms ??
      `Ask ${content.company.name} for the warranty terms of your fixtures and the installation.`,
  );

  pdf.heading('Looking after your lights');

  for (const line of content.careGuide.split('\n').filter((text) => text.trim())) {
    pdf.paragraph(`•  ${line.trim()}`);
  }

  if (content.followUps.length > 0) {
    pdf.heading('Still to do');
    pdf.paragraph('Agreed at the walkthrough; we will come back for these:', { quiet: true });

    for (const item of content.followUps) {
      pdf.paragraph(`•  ${item}`);
    }
  }

  if (content.notes) {
    pdf.heading('Notes');
    pdf.paragraph(content.notes);
  }

  if (content.photos.length > 0) {
    pdf.heading('Photos');

    for (const photo of content.photos) {
      const image = await pdf.embedImage(photo.bytes, photo.contentType);

      if (image) {
        pdf.image(image, 360, 240);
        pdf.paragraph(photo.caption, { quiet: true, size: 9 });
      }
    }
  }

  pdf.heading('Sign-off');
  pdf.paragraph(content.signoff.consentText, { quiet: true, size: 9 });

  const signature = content.signoff.signaturePng
    ? await pdf.embedImage(content.signoff.signaturePng, 'image/png')
    : null;

  if (signature) {
    pdf.image(signature, 220, 70);
  } else {
    await pdf.signatureLine(content.signoff.signerName);
  }

  pdf.fields([
    ['Signed by', content.signoff.signerName],
    ['Signed on', content.signoff.signedOn],
    ['Record', `SHA-256 ${content.signoff.summarySha256}`],
  ]);

  pdf.heading('Questions');
  pdf.fields([
    ['Company', content.company.name],
    ['Phone', content.company.contactPhone],
    ['Email', content.company.contactEmail],
  ]);

  const pack = await pdf.save();

  if (!content.planPdf) {
    return pack;
  }

  // The as-built plan, as its own pages after the pack.
  const merged = await PDFDocument.load(pack.bytes);
  const plan = await PDFDocument.load(content.planPdf);

  for (const page of await merged.copyPages(plan, plan.getPageIndices())) {
    merged.addPage(page);
  }

  return { bytes: await merged.save(), pageCount: merged.getPageCount() };
}
