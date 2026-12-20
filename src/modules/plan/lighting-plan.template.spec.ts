import { PDFDocument } from 'pdf-lib';

import { parseHexColor } from '../documents/pdf-writer.js';
import { renderLightingPlan, type LightingPlanContent } from './lighting-plan.template.js';

const CONTENT: LightingPlanContent = {
  title: 'Lighting plan: Johnson residence',
  preparedOn: 'December 20, 2026',
  company: {
    name: 'Glow Landscape Lighting',
    contactPhone: '+1 512 555 0100',
    contactEmail: null,
    accent: parseHexColor('#F5B700'),
  },
  client: { name: 'Zoë Müller', address: '12 Oak Lane, Austin, TX', phone: '+1 512 555 0199' },
  projectName: 'Johnson residence',
  notes: 'Call before digging: 811.',
  plan: {
    width: 200,
    height: 150,
    feetPerUnit: 1,
    northDeg: 20,
    // Not a real image: the plan must still render, on white.
    image: { bytes: new Uint8Array(16), contentType: 'image/jpeg' },
    zones: [
      {
        name: 'Front walk',
        color: '#2E7D32',
        points: [
          { x: 20, y: 10 },
          { x: 120, y: 10 },
          { x: 120, y: 40 },
          { x: 20, y: 40 },
        ],
      },
    ],
    transformers: [{ x: 5, y: 20, label: 'T1 by the garage' }],
    hubs: [{ x: 160, y: 100 }],
    notes: [{ x: 90, y: 60, number: 1 }],
    fixtures: [
      { x: 40, y: 25, number: 1, aimDeg: null, run: 0 },
      { x: 80, y: 25, number: 2, aimDeg: null, run: 0 },
      { x: 170, y: 120, number: 3, aimDeg: 45, run: 1 },
      { x: 190, y: 140, number: 4, aimDeg: null, run: null },
    ],
    runs: [
      {
        label: 'Front walk',
        cableFt: 84,
        trunk: [
          { x: 5, y: 20 },
          { x: 100, y: 20 },
        ],
        legs: [
          [
            { x: 40, y: 20 },
            { x: 40, y: 25 },
          ],
          [
            { x: 80, y: 20 },
            { x: 80, y: 25 },
          ],
        ],
      },
      {
        label: 'Back oaks',
        cableFt: 230,
        trunk: [
          { x: 5, y: 20 },
          { x: 5, y: 100 },
          { x: 160, y: 100 },
        ],
        legs: [
          [
            { x: 160, y: 100 },
            { x: 170, y: 120 },
          ],
        ],
      },
    ],
  },
  fixtureRows: [
    {
      number: 1,
      label: 'Path 1',
      fixture: 'Demo PL-1',
      zone: 'Front walk',
      run: 'Front walk',
      riseFt: 0,
      voltage: 11.6,
      voltageStatus: 'ok',
    },
    {
      number: 3,
      label: 'Oak uplight',
      fixture: 'Demo SP-35',
      zone: null,
      run: 'Back oaks',
      riseFt: 12,
      voltage: null,
      voltageStatus: null,
    },
  ],
  runRows: [
    {
      label: 'Front walk',
      transformer: 'T1 by the garage',
      cableFt: 84,
      gaugeAwg: 12,
      tapV: 12,
      fixtures: 2,
      lowestVoltage: 11.6,
      inSync: true,
    },
    {
      label: 'Back oaks',
      transformer: 'T1 by the garage',
      cableFt: 230,
      gaugeAwg: 10,
      tapV: null,
      fixtures: 1,
      lowestVoltage: null,
      inSync: false,
    },
  ],
  transformerRows: [
    { label: 'T1 by the garage', model: 'Demo TX-300', capacityW: 300, loadW: 96, loadPercent: 32 },
  ],
  noteRows: [{ number: 1, text: 'Bore under the walk' }],
};

describe('installer lighting plan PDF', () => {
  it('renders the drawing and the schedules into a valid PDF', async () => {
    const { bytes, pageCount } = await renderLightingPlan(CONTENT);
    const pdf = await PDFDocument.load(bytes);

    expect(pdf.getTitle()).toBe('Lighting plan: Johnson residence');
    expect(pageCount).toBe(pdf.getPageCount());
    expect(pageCount).toBeGreaterThanOrEqual(1);
  });

  it('renders an empty plan', async () => {
    const { pageCount } = await renderLightingPlan({
      ...CONTENT,
      plan: {
        ...CONTENT.plan,
        image: undefined,
        northDeg: null,
        zones: [],
        transformers: [],
        hubs: [],
        notes: [],
        fixtures: [],
        runs: [],
      },
      fixtureRows: [],
      runRows: [],
      transformerRows: [],
      noteRows: [],
      client: null,
    });

    expect(pageCount).toBe(1);
  });
});
