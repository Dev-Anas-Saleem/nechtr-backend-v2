import { PDFDocument } from 'pdf-lib';

import { parseHexColor } from './pdf-writer.js';
import { renderProjectSummary, type ProjectSummaryContent } from './project-summary.template.js';

const CONTENT: ProjectSummaryContent = {
  title: 'Lighting design: Johnson residence',
  preparedOn: 'December 19, 2026',
  company: {
    name: 'Glow Landscape Lighting',
    contactEmail: 'hello@glow.example',
    contactPhone: '+1 512 555 0100',
    website: 'https://glow.example',
    address: null,
    accent: parseHexColor('#F5B700'),
  },
  client: {
    name: 'Zoë Müller – “Pat”', // characters outside plain ASCII
    email: 'pat@example.com',
    phone: null,
    address: '12 Oak Lane, Austin, TX 78701',
  },
  project: { name: 'Johnson residence', stage: 'proposed', notes: 'Gate code 1234' },
  scenes: [
    {
      name: 'Front yard',
      notes: null,
      fixtures: [
        { label: 'Oak tree', name: 'Brass bullet spot', brand: 'Demo', model: 'BS-1' },
        { label: null, name: 'Path light', brand: 'Demo', model: 'PL-2' },
      ],
    },
    { name: 'Back patio', notes: 'Bistro lights later', fixtures: [] },
  ],
  warrantyTerms: 'Fixtures: lifetime. Transformer: 10 years. Labor: 2 years.',
};

describe('project summary PDF', () => {
  it('renders a valid PDF with a title and page count', async () => {
    const { bytes, pageCount } = await renderProjectSummary(CONTENT);
    const parsed = await PDFDocument.load(bytes);

    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe('%PDF-');
    expect(parsed.getPageCount()).toBe(pageCount);
    expect(parsed.getTitle()).toBe(CONTENT.title);
  });

  it('breaks long designs across pages', async () => {
    const fixtures = Array.from({ length: 120 }, (_, i) => ({
      label: `Spot ${i}`,
      name: 'Brass bullet spot',
      brand: 'Demo',
      model: 'BS-1',
    }));
    const { pageCount } = await renderProjectSummary({
      ...CONTENT,
      scenes: [{ name: 'Estate', notes: null, fixtures }],
    });

    expect(pageCount).toBeGreaterThan(2);
  });

  it('ignores a logo it cannot read', async () => {
    const { pageCount } = await renderProjectSummary({
      ...CONTENT,
      company: {
        ...CONTENT.company,
        logo: { bytes: new Uint8Array(10), contentType: 'image/png' },
      },
    });

    expect(pageCount).toBeGreaterThanOrEqual(1);
  });

  it('parses brand colours', () => {
    expect(parseHexColor('#FF0000')).toEqual({ r: 1, g: 0, b: 0 });
    expect(parseHexColor('red')).toBeUndefined();
  });
});
