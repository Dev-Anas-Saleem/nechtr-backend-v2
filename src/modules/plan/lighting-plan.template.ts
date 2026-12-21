import { parseHexColor, PdfWriter, type PdfCanvas, type Rgb } from '../documents/pdf-writer.js';

interface Pt {
  x: number;
  y: number;
}

/** Everything the installer plan shows, gathered by LightingPlanContentBuilder. */
export interface LightingPlanContent {
  title: string;
  /** Already formatted in the company's time zone. */
  preparedOn: string;
  company: {
    name: string;
    contactPhone: string | null;
    contactEmail: string | null;
    accent?: Rgb;
    logo?: { bytes: Uint8Array; contentType: string };
  };
  client: { name: string; address: string | null; phone: string | null } | null;
  projectName: string;
  notes: string | null;
  plan: {
    width: number;
    height: number;
    feetPerUnit: number;
    northDeg: number | null;
    image?: { bytes: Uint8Array; contentType: string };
    zones: Array<{ name: string; color: string | null; points: Pt[] }>;
    transformers: Array<Pt & { label: string }>;
    hubs: Pt[];
    notes: Array<Pt & { number: number }>;
    /** `run` is the index into `runs`, or null when unwired. */
    fixtures: Array<Pt & { number: number; aimDeg: number | null; run: number | null }>;
    /** `trunk` starts at the transformer; each leg goes from the trunk to a fixture. */
    runs: Array<{ label: string; cableFt: number; trunk: Pt[]; legs: Array<[Pt, Pt]> }>;
  };
  fixtureRows: Array<{
    /** For the handover pack, which numbers its fixtures the same way. */
    planFixtureId?: string;
    number: number;
    label: string | null;
    fixture: string;
    zone: string | null;
    run: string | null;
    riseFt: number;
    voltage: number | null;
    /** From the check: ok, low, high or unknown (no wattage). */
    voltageStatus: string | null;
  }>;
  runRows: Array<{
    label: string;
    transformer: string;
    cableFt: number | null;
    gaugeAwg: number;
    tapV: number | null;
    fixtures: number;
    lowestVoltage: number | null;
    inSync: boolean;
  }>;
  transformerRows: Array<{
    label: string;
    model: string | null;
    capacityW: number;
    loadW: number | null;
    loadPercent: number | null;
  }>;
  noteRows: Array<{ number: number; text: string }>;
}

/** Run colours, in order; they repeat after eight runs. */
const RUN_COLORS: Rgb[] = [
  { r: 0.13, g: 0.42, b: 0.82 },
  { r: 0.15, g: 0.6, b: 0.33 },
  { r: 0.58, g: 0.3, b: 0.75 },
  { r: 0.85, g: 0.26, b: 0.24 },
  { r: 0.05, g: 0.6, b: 0.62 },
  { r: 0.9, g: 0.5, b: 0.1 },
  { r: 0.45, g: 0.33, b: 0.2 },
  { r: 0.85, g: 0.3, b: 0.6 },
];
const AMBER: Rgb = { r: 0.96, g: 0.72, b: 0 };
const INK: Rgb = { r: 0.12, g: 0.12, b: 0.14 };
const QUIET: Rgb = { r: 0.55, g: 0.55, b: 0.58 };
const WHITE: Rgb = { r: 1, g: 1, b: 1 };
const ZONE_DEFAULT: Rgb = { r: 0.6, g: 0.65, b: 0.7 };
const NICE_FEET = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
const MAX_DRAWING_HEIGHT = 430;

/**
 * The installer plan: the property from above with every zone, transformer, run and numbered
 * fixture, a scale bar and north arrow, then the fixture schedule, the runs and the transformers.
 * No prices: it goes to the crew.
 */
export async function renderLightingPlan(
  content: LightingPlanContent,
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
  pdf.paragraph(
    [
      `Prepared by ${content.company.name} on ${content.preparedOn}`,
      content.client ? `for ${content.client.name}` : null,
      content.client?.address,
    ]
      .filter(Boolean)
      .join(', '),
    { quiet: true },
  );

  const image = content.plan.image
    ? await pdf.embedImage(content.plan.image.bytes, content.plan.image.contentType)
    : null;
  const view = fit(content.plan, MAX_DRAWING_HEIGHT);

  pdf.drawing(view.height, (canvas) => drawPlan(canvas, content.plan, view, image));
  legend(pdf, content.plan.runs);

  if (content.fixtureRows.length > 0) {
    pdf.heading('Fixture schedule');
    pdf.table(
      ['#', 'Where', 'Fixture', 'Zone', 'Run', 'Rise', 'Volts'],
      content.fixtureRows.map((row) => [
        String(row.number),
        row.label ?? '',
        row.fixture,
        row.zone ?? '',
        row.run ?? 'Not wired',
        row.riseFt > 0 ? `${row.riseFt} ft` : '',
        row.voltage === null
          ? ''
          : row.voltageStatus && row.voltageStatus !== 'ok'
            ? `${row.voltage.toFixed(1)} ${row.voltageStatus.toUpperCase()}`
            : row.voltage.toFixed(1),
      ]),
      [0.05, 0.19, 0.3, 0.13, 0.13, 0.08, 0.12],
    );
  }

  if (content.runRows.length > 0) {
    pdf.heading('Wire runs');
    pdf.table(
      ['Run', 'From', 'Cable', 'Gauge', 'Tap', 'Fixtures', 'Lowest'],
      content.runRows.map((row) => [
        row.inSync ? row.label : `${row.label} (check: not synced)`,
        row.transformer,
        row.cableFt !== null ? `${row.cableFt} ft` : 'Not drawn',
        `${row.gaugeAwg} AWG`,
        row.tapV !== null ? `${row.tapV} V` : 'Not set',
        String(row.fixtures),
        row.lowestVoltage !== null ? `${row.lowestVoltage.toFixed(1)} V` : '',
      ]),
      [0.24, 0.2, 0.12, 0.11, 0.1, 0.11, 0.12],
    );
  }

  if (content.transformerRows.length > 0) {
    pdf.heading('Transformers');
    pdf.table(
      ['Transformer', 'Model', 'Rating', 'Load'],
      content.transformerRows.map((row) => [
        row.label,
        row.model ?? 'Custom',
        `${row.capacityW} W`,
        row.loadW !== null ? `${row.loadW} W (${row.loadPercent}%)` : '',
      ]),
      [0.3, 0.34, 0.14, 0.22],
    );
  }

  if (content.noteRows.length > 0) {
    pdf.heading('Notes on the plan');
    pdf.table(
      ['#', 'Note'],
      content.noteRows.map((row) => [`N${row.number}`, row.text]),
      [0.08, 0.92],
    );
  }

  if (content.notes) {
    pdf.heading('Notes');
    pdf.paragraph(content.notes);
  }

  pdf.heading(`Questions? ${content.company.name}`);
  pdf.fields([
    ['Phone', content.company.contactPhone],
    ['Email', content.company.contactEmail],
    ['Client phone', content.client?.phone],
  ]);

  return pdf.save();
}

interface View {
  /** Plan units → points: p' = (p - origin) * scale. */
  origin: Pt;
  scale: number;
  width: number;
  height: number;
}

/** Fits the drawing area and everything on it into the page width and at most `maxHeight`. */
function fit(plan: LightingPlanContent['plan'], maxHeight: number): View {
  const points: Pt[] = [
    { x: 0, y: 0 },
    { x: plan.width, y: plan.height },
    ...plan.zones.flatMap((zone) => zone.points),
    ...plan.transformers,
    ...plan.hubs,
    ...plan.notes,
    ...plan.fixtures,
    ...plan.runs.flatMap((run) => run.trunk),
  ];
  const minX = Math.min(...points.map((p) => p.x));
  const minY = Math.min(...points.map((p) => p.y));
  const spanX = Math.max(...points.map((p) => p.x)) - minX || 1;
  const spanY = Math.max(...points.map((p) => p.y)) - minY || 1;
  const pad = Math.max(spanX, spanY) * 0.03;
  const pageWidth = 504;
  const scale = Math.min(pageWidth / (spanX + 2 * pad), maxHeight / (spanY + 2 * pad));

  return {
    origin: { x: minX - pad, y: minY - pad },
    scale,
    width: pageWidth,
    height: (spanY + 2 * pad) * scale,
  };
}

function drawPlan(
  canvas: PdfCanvas,
  plan: LightingPlanContent['plan'],
  view: View,
  image: Parameters<PdfCanvas['image']>[0] | null,
): void {
  const at = (p: Pt): Pt => ({
    x: (p.x - view.origin.x) * view.scale,
    y: (p.y - view.origin.y) * view.scale,
  });

  canvas.path(
    [
      { x: 0, y: 0 },
      { x: canvas.width, y: 0 },
      { x: canvas.width, y: canvas.height },
      { x: 0, y: canvas.height },
    ],
    { fill: WHITE, stroke: QUIET, strokeWidth: 0.5 },
  );

  if (image) {
    canvas.image(
      image,
      at({ x: 0, y: 0 }),
      plan.width * view.scale,
      plan.height * view.scale,
      0.55,
    );
  }

  for (const zone of plan.zones) {
    const shade = parseHexColor(zone.color) ?? ZONE_DEFAULT;
    const outline = zone.points.map(at);

    // The name sits in the bottom-left corner, away from runs drawn along the top of a bed.

    canvas.path(outline, { fill: shade, fillOpacity: 0.15, stroke: shade, strokeWidth: 0.75 });
    canvas.text(
      {
        x: Math.min(...outline.map((p) => p.x)) + 4,
        y: Math.max(...outline.map((p) => p.y)) - 4,
      },
      zone.name,
      { size: 7, bold: true, color: shade },
    );
  }

  plan.runs.forEach((run, index) => {
    const shade = RUN_COLORS[index % RUN_COLORS.length]!;
    const trunk = run.trunk.map(at);

    canvas.path(trunk, { stroke: shade, strokeWidth: 1.6 }, false);

    for (const [from, to] of run.legs) {
      canvas.path([at(from), at(to)], { stroke: shade, strokeWidth: 0.8, dash: [2, 1.5] }, false);
    }

    const label = labelPoint(trunk);

    canvas.text(label, `${run.label} · ${run.cableFt} ft`, {
      size: 6.5,
      bold: true,
      color: shade,
      center: true,
    });
  });

  for (const hub of plan.hubs) {
    const p = at(hub);

    canvas.path(
      [
        { x: p.x, y: p.y - 4 },
        { x: p.x + 4, y: p.y },
        { x: p.x, y: p.y + 4 },
        { x: p.x - 4, y: p.y },
      ],
      { fill: INK },
    );
  }

  for (const transformer of plan.transformers) {
    const p = at(transformer);

    canvas.path(
      [
        { x: p.x - 6, y: p.y - 6 },
        { x: p.x + 6, y: p.y - 6 },
        { x: p.x + 6, y: p.y + 6 },
        { x: p.x - 6, y: p.y + 6 },
      ],
      { fill: AMBER, stroke: INK, strokeWidth: 0.75 },
    );
    canvas.text({ x: p.x, y: p.y + 2.4 }, 'T', { size: 7, bold: true, center: true });
    canvas.text({ x: p.x - 6, y: p.y - 9 }, transformer.label, { size: 6.5, bold: true });
  }

  for (const fixture of plan.fixtures) {
    const p = at(fixture);
    const shade = fixture.run !== null ? RUN_COLORS[fixture.run % RUN_COLORS.length]! : QUIET;

    if (fixture.aimDeg !== null) {
      const radians = (fixture.aimDeg * Math.PI) / 180;

      canvas.path(
        [p, { x: p.x + Math.sin(radians) * 11, y: p.y - Math.cos(radians) * 11 }],
        { stroke: shade, strokeWidth: 0.9 },
        false,
      );
    }

    canvas.circle(p, 5, { fill: WHITE, stroke: shade, strokeWidth: 1.2 });
    canvas.text({ x: p.x, y: p.y + 1.9 }, String(fixture.number), {
      size: 5.5,
      bold: true,
      center: true,
    });
  }

  for (const note of plan.notes) {
    const p = at(note);

    canvas.circle(p, 4.5, { fill: INK });
    canvas.text({ x: p.x, y: p.y + 1.8 }, `N${note.number}`, {
      size: 4.5,
      bold: true,
      color: WHITE,
      center: true,
    });
  }

  scaleBar(canvas, view, plan.feetPerUnit);

  if (plan.northDeg !== null) {
    northArrow(canvas, plan.northDeg);
  }
}

/** A bar of a round number of feet, about a fifth of the drawing wide, bottom left. */
function scaleBar(canvas: PdfCanvas, view: View, feetPerUnit: number): void {
  const pointsPerFoot = view.scale / feetPerUnit;
  const target = canvas.width / 5 / pointsPerFoot;
  const feet = NICE_FEET.reduce((best, n) =>
    Math.abs(n - target) < Math.abs(best - target) ? n : best,
  );
  const length = feet * pointsPerFoot;
  const y = canvas.height - 10;

  canvas.path(
    [
      { x: 6, y: y - 12 },
      { x: 18 + length, y: y - 12 },
      { x: 18 + length, y: y + 4 },
      { x: 6, y: y + 4 },
    ],
    { fill: WHITE, fillOpacity: 0.85 },
  );
  canvas.path(
    [
      { x: 12, y: y - 3 },
      { x: 12, y },
      { x: 12 + length, y },
      { x: 12 + length, y: y - 3 },
    ],
    { stroke: INK, strokeWidth: 1 },
    false,
  );
  canvas.text({ x: 12 + length / 2, y: y - 5 }, `${feet} ft`, { size: 6.5, center: true });
}

function northArrow(canvas: PdfCanvas, northDeg: number): void {
  const center = { x: canvas.width - 22, y: 34 };
  const radians = (northDeg * Math.PI) / 180;
  const tip = { x: center.x + Math.sin(radians) * 12, y: center.y - Math.cos(radians) * 12 };
  const tail = { x: center.x - Math.sin(radians) * 12, y: center.y + Math.cos(radians) * 12 };

  canvas.circle(center, 15, { fill: WHITE, fillOpacity: 0.85 });
  canvas.path([tail, tip], { stroke: INK, strokeWidth: 1.2 }, false);
  canvas.circle(tip, 1.8, { fill: INK });
  canvas.text(
    { x: center.x + Math.sin(radians) * 20, y: center.y - Math.cos(radians) * 20 + 2.5 },
    'N',
    { size: 7, bold: true, center: true },
  );
}

/** One line per run: its colour and name. */
function legend(pdf: PdfWriter, runs: LightingPlanContent['plan']['runs']): void {
  if (runs.length === 0) {
    return;
  }

  const rows = Math.ceil(runs.length / 3);

  pdf.drawing(rows * 12 + 4, (canvas) => {
    runs.forEach((run, index) => {
      const x = (index % 3) * 168;
      const y = Math.floor(index / 3) * 12 + 8;
      const shade = RUN_COLORS[index % RUN_COLORS.length]!;

      canvas.path(
        [
          { x, y: y - 3 },
          { x: x + 16, y: y - 3 },
        ],
        { stroke: shade, strokeWidth: 2 },
        false,
      );
      canvas.text({ x: x + 20, y }, `${run.label} (${run.cableFt} ft)`, { size: 7.5 });
    });
  });
}

/** Where to write a run's name: the middle of its longest stretch. */
function labelPoint(trunk: Pt[]): Pt {
  if (trunk.length < 2) {
    return { x: trunk[0]!.x, y: trunk[0]!.y - 10 };
  }

  let best = { length: -1, mid: trunk[0]! };

  for (let i = 1; i < trunk.length; i++) {
    const a = trunk[i - 1]!;
    const b = trunk[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);

    if (length > best.length) {
      best = { length, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    }
  }

  return { x: best.mid.x, y: best.mid.y - 4 };
}
