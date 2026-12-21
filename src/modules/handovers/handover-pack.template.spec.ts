import { PDFDocument } from 'pdf-lib';

import { renderHandoverPack, type HandoverPackContent } from './handover-pack.template.js';

function content(overrides: Partial<HandoverPackContent> = {}): HandoverPackContent {
  return {
    projectName: 'Johnson residence',
    completedOn: 'March 5, 2027',
    company: { name: 'Glow Co', contactPhone: '555-0100', contactEmail: 'office@glow.example' },
    client: { name: 'Pat Johnson', address: '12 Oak Lane' },
    installedOn: 'March 2, 2027',
    fixtures: [
      {
        number: 1,
        name: 'Brass bullet spot',
        label: 'Oak',
        aimDeg: 30,
        beamDeg: 36,
        brightnessPct: 60,
        lamp: 'MR16 LED 4 W',
        colorTempK: 2700,
      },
    ],
    controls: [{ name: 'Transformer 1 timer', setting: 'Dusk to 11 PM' }],
    warrantyTerms: 'Fixtures: lifetime.',
    careGuide: 'Wipe the lenses.\nTrim the plants.',
    followUps: ['Trim the boxwood'],
    notes: null,
    photos: [],
    signoff: {
      signerName: 'Pat Johnson',
      signedOn: 'March 5, 2027',
      signaturePng: null,
      consentText: 'I accept the work as installed.',
      summarySha256: 'a'.repeat(64),
    },
    planPdf: null,
    ...overrides,
  };
}

describe('renderHandoverPack', () => {
  it('renders the pack on its own', async () => {
    const pdf = await renderHandoverPack(content());
    const loaded = await PDFDocument.load(pdf.bytes);

    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(loaded.getPageCount()).toBe(pdf.pageCount);
    expect(loaded.getTitle()).toBe('Lighting handover: Johnson residence');
  });

  it('appends the as-built plan pages after its own', async () => {
    const alone = await renderHandoverPack(content());
    const plan = await PDFDocument.create();

    plan.addPage();
    plan.addPage();

    const merged = await renderHandoverPack(content({ planPdf: await plan.save() }));

    expect(merged.pageCount).toBe(alone.pageCount + 2);
    expect((await PDFDocument.load(merged.bytes)).getPageCount()).toBe(merged.pageCount);
  });

  it('skips a photo it cannot read rather than failing', async () => {
    const pdf = await renderHandoverPack(
      content({
        photos: [{ bytes: new Uint8Array(10), contentType: 'image/jpeg', caption: 'Broken' }],
      }),
    );

    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
  });
});
