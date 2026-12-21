import { PDFDocument } from 'pdf-lib';

import { renderServiceReport } from './service-report.template.js';

describe('service visit report', () => {
  it('renders a report with the checklist, the work log and claims', async () => {
    const pdf = await renderServiceReport({
      title: 'Maintenance visit: Johnson residence',
      projectName: 'Johnson residence',
      visitedOn: 'September 14, 2027',
      kind: 'maintenance',
      company: { name: 'Bright Yards', contactPhone: '555-0100', contactEmail: null },
      client: { name: 'Pat Johnson', address: '12 Oak St, Austin, TX' },
      planName: 'Care Plus',
      nextVisitDueOn: '2028-03-15',
      summary: 'Cleaned every lens and re-aimed the oak uplight.',
      checklist: [
        { title: 'Clean lenses', done: true, note: null },
        { title: 'Check timer', done: false, note: 'Client away; timer room locked' },
      ],
      work: [
        { asset: 'Bronze up light (Oak)', action: 'adjusted', notes: 'Re-aimed to 40°' },
        { asset: null, action: 'checked', notes: 'Voltage 11.8 V at the far end' },
      ],
      claims: [{ asset: 'Path light (Steps)', issue: 'Driver failed', inWarranty: true }],
    });
    const parsed = await PDFDocument.load(pdf.bytes);

    expect(pdf.pageCount).toBeGreaterThanOrEqual(1);
    expect(parsed.getPageCount()).toBe(pdf.pageCount);
    expect(parsed.getTitle()).toBe('Maintenance visit: Johnson residence');
  });

  it('renders a bare repair visit', async () => {
    const pdf = await renderServiceReport({
      title: 'Repair visit',
      projectName: 'Lake house',
      visitedOn: 'May 2, 2028',
      kind: 'repair',
      company: { name: 'Bright Yards', contactPhone: null, contactEmail: null },
      client: null,
      planName: null,
      nextVisitDueOn: null,
      summary: null,
      checklist: [],
      work: [],
      claims: [],
    });

    expect(pdf.pageCount).toBe(1);
  });
});
