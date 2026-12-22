/**
 * Development seed: a demo brand with a few typical landscape lighting fixtures and accessories,
 * Nechtr default bundle rules, and a demo supplier with prices, so the catalog, BOMs and pricing
 * are not empty when trying the app locally. Also a demo company owned by the dev user
 * `dev:anas:anas@example.com`, with pricing settings, two clients with properties and a project,
 * to explore in Swagger, buying from the demo supplier, with a draft proposal ready to send and a
 * site survey whose back wire run needs a fix, a lighting plan of it ready to sync, and a lead
 * pipeline (a website form, three leads, a booked night demo), an AI avatar for presenter
 * videos (placeholder HeyGen ids), and a made-up Stripe account so invoices can be paid online
 * with STRIPE_PROVIDER=fake. The dev user is also Nechtr staff (super_admin) for the admin app,
 * and the company has its own install checklist and two service plans to sell; the demo supplier
 * takes orders by email. The first client has a demo smart controller (fake provider) with four
 * named zones, in the asset register. A second
 * brand and supplier give the marketplace something to compare. The
 * specs and prices are generic examples, not a real product line.
 * Safe to run more than once. Refuses to run with NODE_ENV=production.
 *
 *   npm run db:seed
 */
import { randomBytes } from 'node:crypto';

import { and, eq, inArray, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { newId } from '../src/common/ids.js';
import { normalizePhrase } from '../src/common/phrase.js';
import {
  accessories,
  appointmentAssignees,
  appointments,
  bundleRules,
  checklistTemplates,
  companies,
  companyMemberships,
  companySettings,
  companySuppliers,
  controllerZones,
  customers,
  fixtureBrands,
  fixtures,
  installedAssets,
  leads,
  leadSources,
  lightingControllers,
  lightingPlans,
  paymentAccounts,
  planFixtures,
  planMarkers,
  planRunFixtures,
  planWireRuns,
  planZones,
  projects,
  properties,
  proposalOptions,
  proposals,
  servicePlans,
  sitePowerSources,
  siteSurveyAreas,
  siteSurveys,
  siteTransformers,
  siteWireRunFixtures,
  siteWireRuns,
  supplierItems,
  suppliers,
  users,
  videoPresenters,
} from '../src/database/schema/index.js';
import { BUILT_IN_CHECKLIST } from '../src/modules/installs/built-in-checklist.js';

const BRAND = 'Nechtr Demo';

const FIXTURES: Omit<typeof fixtures.$inferInsert, 'id' | 'brandId'>[] = [
  {
    model: 'DEMO-PATH-1',
    aliases: ['mushroom', 'mushroom light'],
    name: 'Demo path light',
    fixtureType: 'path',
    beamType: 'downward',
    lumens: 150,
    wattage: 3,
    colorTempK: 2700,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
    finish: 'Bronze',
    renderHints: { prompt: 'small mushroom-cap path light' },
  },
  {
    model: 'DEMO-SPOT-35',
    aliases: ['bullet', 'brass bullet', 'narrow bullet'],
    name: 'Demo bullet spotlight, 35°',
    fixtureType: 'spot',
    beamType: 'narrow_flood',
    beamAngleDeg: 35,
    lumens: 350,
    wattage: 5,
    colorTempK: 2700,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
    finish: 'Brass',
    renderHints: { intensity: 0.8 },
  },
  {
    model: 'DEMO-SPOT-60',
    aliases: ['wide bullet'],
    name: 'Demo bullet spotlight, 60°',
    fixtureType: 'spot',
    beamType: 'flood',
    beamAngleDeg: 60,
    lumens: 350,
    wattage: 5,
    colorTempK: 3000,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
    finish: 'Brass',
  },
  {
    model: 'DEMO-WELL-1',
    aliases: ['well light', 'in grade'],
    name: 'Demo in-ground well light',
    fixtureType: 'well',
    beamType: 'flood',
    beamAngleDeg: 45,
    lumens: 400,
    wattage: 6,
    colorTempK: 2700,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
    ipRating: 'IP68',
  },
  {
    model: 'DEMO-WASH-1',
    aliases: ['wall washer'],
    name: 'Demo wall wash light',
    fixtureType: 'wall_wash',
    beamType: 'wash',
    beamAngleDeg: 120,
    lumens: 500,
    wattage: 8,
    colorTempK: 2700,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
  },
  {
    model: 'DEMO-HARD-1',
    aliases: ['step light', 'paver light'],
    name: 'Demo hardscape step light',
    fixtureType: 'hardscape',
    beamType: 'downward',
    lumens: 100,
    wattage: 2,
    colorTempK: 2700,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
  },
];

/** As the demo company's warranty terms say: fixtures lifetime, transformers 10 years. */
const FIXTURE_WARRANTY_MONTHS = 1200;

function accessoryWarranty(kind: (typeof accessories.$inferInsert)['kind']): number | null {
  return kind === 'transformer' ? 120 : null;
}

const ACCESSORIES: Omit<typeof accessories.$inferInsert, 'id' | 'brandId'>[] = [
  {
    model: 'DEMO-TX-300',
    name: 'Demo 300 W transformer',
    kind: 'transformer',
    capacityW: 300,
    tapsV: [12, 13, 14, 15],
    aliases: ['transformer', '300 watt transformer'],
  },
  {
    model: 'DEMO-TX-600',
    name: 'Demo 600 W transformer',
    kind: 'transformer',
    capacityW: 600,
    tapsV: [12, 13, 14, 15, 16, 17, 18],
    aliases: ['600 watt transformer'],
  },
  {
    model: 'DEMO-WIRE-12',
    name: 'Demo 12/2 direct burial wire',
    kind: 'wire',
    unit: 'ft',
    packSize: 250,
    gaugeAwg: 12,
    aliases: ['wire', '12 2 wire'],
  },
  {
    model: 'DEMO-WIRE-10',
    name: 'Demo 10/2 direct burial wire',
    kind: 'wire',
    unit: 'ft',
    packSize: 250,
    gaugeAwg: 10,
    aliases: ['10 2 wire'],
  },
  { model: 'DEMO-CONN', name: 'Demo waterproof wire connector', kind: 'connector' },
  { model: 'DEMO-STAKE', name: 'Demo ground stake', kind: 'stake', aliases: ['stake'] },
];

/** Nechtr defaults every company gets (a company can replace any of them). */
const RULES: Array<
  Pick<
    typeof bundleRules.$inferInsert,
    'name' | 'fixtureType' | 'mode' | 'quantity' | 'loadFactor'
  > & {
    accessoryModel: string;
  }
> = [
  { name: 'Connector per fixture', accessoryModel: 'DEMO-CONN', mode: 'per_fixture', quantity: 1 },
  {
    name: '25 ft of wire per fixture',
    accessoryModel: 'DEMO-WIRE-12',
    mode: 'per_fixture',
    quantity: 25,
  },
  {
    name: 'Stake per spotlight',
    accessoryModel: 'DEMO-STAKE',
    fixtureType: 'spot',
    mode: 'per_fixture',
    quantity: 1,
  },
  {
    name: 'Transformers by load',
    accessoryModel: 'DEMO-TX-300',
    mode: 'per_watts',
    quantity: 1,
    loadFactor: 0.8,
  },
];

const SUPPLIER = 'Demo Lighting Supply';
const SUPPLIER_EMAIL = 'orders@demo-supply.example';

/** List prices in cents, by model. Wire is per foot. */
const PRICES: Record<string, number> = {
  'DEMO-PATH-1': 7900,
  'DEMO-SPOT-35': 8900,
  'DEMO-SPOT-60': 8900,
  'DEMO-WELL-1': 12900,
  'DEMO-WASH-1': 11900,
  'DEMO-HARD-1': 6900,
  'DEMO-TX-300': 34900,
  'DEMO-TX-600': 52900,
  'DEMO-WIRE-12': 45,
  'DEMO-WIRE-10': 72,
  'DEMO-CONN': 250,
  'DEMO-STAKE': 600,
};

/**
 * A second brand and supplier, so the marketplace has something to compare. The demo company does
 * not buy from this supplier yet. It also sells some of the first brand, at other prices.
 */
const SECOND_BRAND = 'Shoreline Demo';
const SECOND_FIXTURES: Omit<typeof fixtures.$inferInsert, 'id' | 'brandId'>[] = [
  {
    model: 'SHORE-BOL-1',
    name: 'Shoreline bollard, copper',
    fixtureType: 'bollard',
    beamType: 'omni',
    lumens: 450,
    wattage: 7,
    colorTempK: 2700,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
    finish: 'Copper',
  },
  {
    model: 'SHORE-UW-1',
    name: 'Shoreline underwater dock light',
    fixtureType: 'underwater',
    beamType: 'flood',
    lumens: 600,
    wattage: 9,
    colorTempK: 3000,
    voltage: '12V',
    minVoltage: 9,
    maxVoltage: 15,
    ipRating: 'IP68',
  },
];
const SECOND_SUPPLIER = 'Demo Coast Wholesale';
const SECOND_PRICES: Array<
  Pick<
    typeof supplierItems.$inferInsert,
    'unitPriceCents' | 'stockStatus' | 'leadTimeDays' | 'minQuantity' | 'orderMultiple'
  > & { model: string }
> = [
  { model: 'SHORE-BOL-1', unitPriceCents: 18900, stockStatus: 'in_stock', leadTimeDays: 3 },
  { model: 'SHORE-UW-1', unitPriceCents: 24900, stockStatus: 'special_order', leadTimeDays: 21 },
  { model: 'DEMO-PATH-1', unitPriceCents: 7450, stockStatus: 'in_stock', leadTimeDays: 3 },
  { model: 'DEMO-SPOT-35', unitPriceCents: 9200, stockStatus: 'low_stock', leadTimeDays: 5 },
  {
    model: 'DEMO-WIRE-12',
    unitPriceCents: 39,
    stockStatus: 'in_stock',
    leadTimeDays: 3,
    minQuantity: 250,
    orderMultiple: 250,
  },
];

type SeedTx = Parameters<Parameters<ReturnType<typeof drizzle>['transaction']>[0]>[0];

const DEMO_USER = { uid: 'anas', email: 'anas@example.com' };
const DEMO_COMPANY = 'Demo Landscape Lighting';

const DEMO_CLIENTS = [
  {
    name: 'Pat Johnson',
    email: 'pat@example.com',
    phone: '+15125550100',
    preferredChannel: 'email' as const,
    property: {
      label: 'Home',
      addressLine1: '12 Oak Lane',
      city: 'Austin',
      region: 'TX',
      postalCode: '78701',
      latitude: 30.2672,
      longitude: -97.7431,
      notes: 'Gate code 1234. Friendly dog in the backyard.',
    },
    project: { name: 'Johnson residence, front and back', stage: 'design' as const },
  },
  {
    name: 'Ana Nguyen',
    email: 'ana@example.com',
    phone: '+15125550101',
    preferredChannel: 'sms' as const,
    property: {
      label: 'Lake house',
      addressLine1: '1 Shore Drive',
      city: 'Marble Falls',
      region: 'TX',
      postalCode: '78654',
      notes: null,
    },
    project: { name: 'Nguyen lake house dock lighting', stage: 'proposed' as const },
  },
];

/**
 * The demo company for `dev:anas:anas@example.com`. Only created once: if the company exists it
 * is left as it is, so changes made while exploring are kept.
 */
async function seedDemoCompany(tx: SeedTx): Promise<{ companyId: string; userId: string }> {
  await tx
    .insert(users)
    .values({
      id: newId(),
      firebaseUid: DEMO_USER.uid,
      email: DEMO_USER.email,
      displayName: 'Anas',
    })
    .onConflictDoNothing({ target: users.firebaseUid });

  const [user] = await tx.select().from(users).where(eq(users.firebaseUid, DEMO_USER.uid));
  const [existing] = await tx
    .select({ id: companies.id })
    .from(companies)
    .innerJoin(companyMemberships, eq(companyMemberships.companyId, companies.id))
    .where(and(eq(companies.name, DEMO_COMPANY), eq(companyMemberships.userId, user!.id)));

  if (existing) {
    console.log(`Demo company "${DEMO_COMPANY}" already there: X-Company-Id ${existing.id}`);

    return { companyId: existing.id, userId: user!.id };
  }

  const companyId = newId();
  const by = { createdBy: user!.id, updatedBy: user!.id };

  await tx
    .insert(companies)
    .values({ id: companyId, name: DEMO_COMPANY, branding: { primaryColor: '#F5B700' }, ...by });
  await tx
    .insert(companyMemberships)
    .values({ id: newId(), companyId, userId: user!.id, role: 'owner', ...by });
  await tx.insert(companySettings).values({
    companyId,
    laborRateCents: 8500,
    markupPercent: 35,
    taxRatePercent: 8.25,
    depositPercent: 50,
    proposalTerms: 'Prices are good for 30 days. A 50% deposit schedules the install.',
    warrantyTerms: 'Fixtures: lifetime. Transformer: 10 years. Installation labor: 2 years.',
    businessHours: (['mon', 'tue', 'wed', 'thu', 'fri'] as const).map((day) => ({
      day,
      open: '08:00',
      close: '18:00',
    })),
    contactEmail: 'office@demo-lighting.example',
    contactPhone: '+1 512 555 0199',
    website: 'https://demo-lighting.example',
    ...by,
  });

  for (const client of DEMO_CLIENTS) {
    const customerId = newId();
    const propertyId = newId();

    await tx.insert(customers).values({
      id: customerId,
      companyId,
      name: client.name,
      email: client.email,
      phone: client.phone,
      preferredChannel: client.preferredChannel,
      ...by,
    });
    await tx
      .insert(properties)
      .values({ id: propertyId, companyId, customerId, ...client.property, ...by });
    await tx.insert(projects).values({
      id: newId(),
      companyId,
      propertyId,
      name: client.project.name,
      stage: client.project.stage,
      ...by,
    });
  }

  console.log(
    `Demo company "${DEMO_COMPANY}" with ${DEMO_CLIENTS.length} clients and projects.\n` +
      `  Sign in as dev:${DEMO_USER.uid}:${DEMO_USER.email} with X-Company-Id ${companyId}`,
  );

  return { companyId, userId: user!.id };
}

/**
 * The demo company buys from the demo supplier, and the first client's project has a draft
 * proposal with good, better and best options, ready to send. Added to a demo company made by an
 * earlier seed too; left alone once the company has any proposal.
 */
async function seedDemoProposal(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
  supplierId: string,
): Promise<void> {
  const by = { createdBy: userId, updatedBy: userId };

  await tx
    .insert(companySuppliers)
    .values({ id: newId(), companyId, supplierId, preferred: true, ...by })
    .onConflictDoNothing();

  const [any] = await tx
    .select({ id: proposals.id })
    .from(proposals)
    .where(eq(proposals.companyId, companyId))
    .limit(1);
  const [project] = await tx
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(
      and(eq(projects.companyId, companyId), eq(projects.name, DEMO_CLIENTS[0]!.project.name)),
    );

  if (any || !project) {
    return;
  }

  const proposalId = newId();
  const options = [
    {
      name: 'Good',
      description: 'The front of the house and the walkway: 8 path lights and 4 uplights.',
      materialCostCents: 120_000,
      laborHours: 6,
    },
    {
      name: 'Better',
      description: 'Adds the two oaks and the driveway, with a smart timer.',
      materialCostCents: 185_000,
      laborHours: 9,
      discountCents: 10_000,
    },
    {
      name: 'Best',
      description: 'The whole property, front and back, with zones you control from an app.',
      materialCostCents: 290_000,
      laborHours: 14,
    },
  ].map((option, position) => ({ ...option, id: newId(), companyId, proposalId, position, ...by }));

  await tx.insert(proposals).values({
    id: proposalId,
    companyId,
    projectId: project.id,
    number: 1001,
    title: `Lighting proposal: ${project.name}`,
    intro: 'Thanks for walking the yard with us. Here are three ways to light it.',
    terms: 'Prices are good for 30 days. A 50% deposit schedules the install.',
    validDays: 30,
    recommendedOptionId: options[1]!.id,
    ...by,
  });
  await tx.insert(proposalOptions).values(options);
  console.log(`  Draft proposal 1001 with good, better and best options: ${proposalId}`);
}

/**
 * A site survey on the first client's project: measured areas, the garage outlet, a 300 W
 * transformer and two wire runs. The back run is long on 12 AWG at the 12 V tap, so the
 * electrical check has something to flag and fix. Left alone once the project has a survey.
 */
async function seedDemoSurvey(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
  brandId: string,
): Promise<void> {
  const by = { createdBy: userId, updatedBy: userId };
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(eq(projects.companyId, companyId), eq(projects.name, DEMO_CLIENTS[0]!.project.name)),
    );

  if (!project) {
    return;
  }

  const [existing] = await tx
    .select({ id: siteSurveys.id })
    .from(siteSurveys)
    .where(eq(siteSurveys.projectId, project.id));

  if (existing) {
    return;
  }

  const models = new Map(
    [
      ...(await tx
        .select({ id: fixtures.id, model: fixtures.model })
        .from(fixtures)
        .where(eq(fixtures.brandId, brandId))),
      ...(await tx
        .select({ id: accessories.id, model: accessories.model })
        .from(accessories)
        .where(eq(accessories.brandId, brandId))),
    ].map((row) => [row.model, row.id]),
  );
  const surveyId = newId();
  const outletId = newId();
  const transformerId = newId();
  const frontRun = newId();
  const backRun = newId();

  await tx.insert(siteSurveys).values({
    id: surveyId,
    companyId,
    projectId: project.id,
    visitDate: new Date().toISOString().slice(0, 10),
    soilType: 'clay',
    hasIrrigation: true,
    obstacles: 'Oak roots along the front walk; sprinkler heads every 15 ft in the back.',
    accessNotes: 'Gate code 1234. Friendly dog in the backyard.',
    ...by,
  });
  await tx.insert(siteSurveyAreas).values(
    [
      { name: 'Front walk', kind: 'walkway' as const, lengthFt: 40, widthFt: 4 },
      { name: 'House front', kind: 'facade' as const, lengthFt: 60, heightFt: 22 },
      { name: 'Back oaks', kind: 'tree' as const, heightFt: 35 },
    ].map((area) => ({ ...area, id: newId(), companyId, surveyId, ...by })),
  );
  await tx.insert(sitePowerSources).values({
    id: outletId,
    companyId,
    surveyId,
    label: 'Garage outlet',
    kind: 'outlet',
    location: 'Left of the garage door, 18 in up',
    circuitAmps: 20,
    gfci: true,
    weatherproofCover: true,
    ...by,
  });
  await tx.insert(siteTransformers).values({
    id: transformerId,
    companyId,
    surveyId,
    label: 'T1 by the garage',
    accessoryId: models.get('DEMO-TX-300')!,
    capacityW: 300,
    tapsV: [12, 13, 14, 15],
    powerSourceId: outletId,
    ...by,
  });
  await tx.insert(siteWireRuns).values(
    [
      { id: frontRun, label: 'Front walk', gaugeAwg: 12 as const, tapV: 12 },
      { id: backRun, label: 'Back oaks', gaugeAwg: 12 as const, tapV: 12 },
    ].map((run) => ({ ...run, companyId, surveyId, transformerId, ...by })),
  );

  const path = models.get('DEMO-PATH-1')!;
  const spot = models.get('DEMO-SPOT-35')!;
  const well = models.get('DEMO-WELL-1')!;
  const stops = [
    ...[25, 10, 10, 10].map((distanceFt) => ({ runId: frontRun, fixtureId: path, distanceFt })),
    { runId: backRun, fixtureId: spot, distanceFt: 220, label: 'Oak 1 uplight' },
    { runId: backRun, fixtureId: spot, distanceFt: 15, label: 'Oak 1 uplight' },
    { runId: backRun, fixtureId: spot, distanceFt: 15, label: 'Oak 2 uplight' },
    { runId: backRun, fixtureId: spot, distanceFt: 15, label: 'Oak 2 uplight' },
    { runId: backRun, fixtureId: well, distanceFt: 20, label: 'Fence well light' },
    { runId: backRun, fixtureId: well, distanceFt: 20, label: 'Fence well light' },
  ];

  await tx.insert(siteWireRunFixtures).values(
    stops.map((stop, index) => ({
      ...stop,
      id: newId(),
      companyId,
      position: stop.runId === frontRun ? index : index - 4,
    })),
  );
  console.log(`  Site survey with 2 wire runs (the back one needs a fix): ${surveyId}`);
  await seedDemoPlan(tx, { companyId, userId }, project.id, {
    transformerId,
    frontRun,
    backRun,
    models: { path, spot, well },
  });
}

/**
 * The top-down plan of the demo survey, on a blank grid in feet: zones, the transformer by the
 * garage, both runs drawn with their fixtures and a note for the crew. Not synced, so the plan
 * shows the survey is out of date until POST .../plan/sync-survey.
 */
async function seedDemoPlan(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
  projectId: string,
  wiring: {
    transformerId: string;
    frontRun: string;
    backRun: string;
    models: { path: string; spot: string; well: string };
  },
): Promise<void> {
  const by = { createdBy: userId, updatedBy: userId };
  const planId = newId();
  const frontPlanRun = newId();
  const backPlanRun = newId();
  const { path, spot, well } = wiring.models;

  await tx.insert(lightingPlans).values({
    id: planId,
    companyId,
    projectId,
    width: 160,
    height: 120,
    northDeg: 0,
    notes: 'Keep cable 6 in deep; hand-dig near the oak roots.',
    ...by,
  });
  await tx.insert(planZones).values(
    [
      { name: 'Front walk', color: '#2E7D32', box: [30, 54, 70, 68] },
      { name: 'Back oaks', color: '#1565C0', box: [125, 20, 155, 105] },
    ].map(({ box: [left, top, right, bottom], ...zone }) => ({
      ...zone,
      id: newId(),
      companyId,
      planId,
      points: [
        { x: left!, y: top! },
        { x: right!, y: top! },
        { x: right!, y: bottom! },
        { x: left!, y: bottom! },
      ],
      ...by,
    })),
  );
  await tx.insert(planMarkers).values([
    {
      id: newId(),
      companyId,
      planId,
      kind: 'transformer' as const,
      transformerId: wiring.transformerId,
      x: 10,
      y: 60,
      ...by,
    },
    {
      id: newId(),
      companyId,
      planId,
      kind: 'note' as const,
      x: 10,
      y: 85,
      label: 'Bore under the driveway',
      ...by,
    },
  ]);
  await tx.insert(planWireRuns).values(
    [
      { id: frontPlanRun, wireRunId: wiring.frontRun, path: [{ x: 65, y: 60 }] },
      {
        id: backPlanRun,
        wireRunId: wiring.backRun,
        path: [
          { x: 10, y: 110 },
          { x: 140, y: 110 },
          { x: 140, y: 30 },
        ],
      },
    ].map((run) => ({ ...run, companyId, planId, ...by })),
  );

  const fixturesOnPlan = [
    ...[35, 45, 55, 65].map((x, i) => ({
      fixtureId: path,
      x,
      y: 62,
      label: `Path ${i + 1}`,
      runId: frontPlanRun,
    })),
    ...[95, 80, 65, 50].map((y, i) => ({
      fixtureId: spot,
      x: 143,
      y,
      aimDeg: 270,
      riseFt: 0,
      label: `Oak ${Math.floor(i / 2) + 1} uplight`,
      runId: backPlanRun,
    })),
    ...[40, 30].map((y) => ({
      fixtureId: well,
      x: 143,
      y,
      label: 'Fence well light',
      runId: backPlanRun,
    })),
  ].map((fixture) => ({ ...fixture, id: newId() }));

  await tx
    .insert(planFixtures)
    .values(
      fixturesOnPlan.map(({ runId: _, ...fixture }) => ({ ...fixture, companyId, planId, ...by })),
    );
  await tx.insert(planRunFixtures).values(
    fixturesOnPlan.map((fixture) => ({
      id: newId(),
      companyId,
      runId: fixture.runId,
      planFixtureId: fixture.id,
    })),
  );
  console.log(`  Lighting plan with 2 drawn runs, ready to sync to the survey: ${planId}`);
}

/**
 * The demo company's lead pipeline: a website form source, three leads in different statuses, and
 * a night demo booked for one of them. Left alone once the company has any lead source.
 */
async function seedDemoLeads(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<void> {
  const [existing] = await tx
    .select({ id: leadSources.id })
    .from(leadSources)
    .where(eq(leadSources.companyId, companyId));

  if (existing) {
    return;
  }

  const by = { createdBy: userId, updatedBy: userId };
  const sourceId = newId();
  const formKey = `demo-${randomBytes(12).toString('base64url')}`;

  await tx.insert(leadSources).values({
    id: sourceId,
    companyId,
    name: 'Website form',
    kind: 'website_form',
    formKey,
    defaultOwnerId: userId,
    ...by,
  });

  const [newLead, contacted, booked] = [newId(), newId(), newId()];

  await tx.insert(leads).values([
    {
      id: newLead,
      companyId,
      sourceId,
      ownerId: userId,
      name: 'Morgan Diaz',
      email: 'morgan@example.com',
      phone: '+15125550161',
      addressLine1: '88 Cedar Ct',
      city: 'Austin',
      region: 'TX',
      message: 'Path lights and uplights on two big oaks',
      ...by,
    },
    {
      id: contacted,
      companyId,
      sourceId,
      ownerId: userId,
      status: 'contacted',
      name: 'Riley Chen',
      phone: '+15125550162',
      addressLine1: '7 Pine Ct',
      city: 'Round Rock',
      region: 'TX',
      message: 'Pool area and the back patio',
      notes: 'Called back, prefers evenings',
      ...by,
    },
    {
      id: booked,
      companyId,
      ownerId: userId,
      status: 'booked',
      name: 'Taylor Brooks',
      email: 'taylor@example.com',
      phone: '+15125550163',
      addressLine1: '1500 Hilltop Rd',
      city: 'Austin',
      region: 'TX',
      notes: 'Referral from the Johnsons',
      ...by,
    },
  ]);

  // A night demo two days from now, 7 PM Central.
  const startsAt = new Date(Date.now() + 2 * 24 * 3600 * 1000);

  startsAt.setUTCHours(1, 0, 0, 0);

  const appointmentId = newId();

  await tx.insert(appointments).values({
    id: appointmentId,
    companyId,
    type: 'night_demo',
    title: 'Night demo: Taylor Brooks',
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3600 * 1000),
    leadId: booked,
    notifyClient: false,
    ...by,
  });
  await tx.insert(appointmentAssignees).values({ companyId, appointmentId, userId });

  console.log(
    `3 demo leads and a night demo. Website form: http://localhost:3000/v1/public/lead-forms/${formKey}`,
  );
}

/**
 * Anas's AI avatar for presenter videos. The HeyGen ids are placeholders: with AVATAR_PROVIDER=fake
 * they are never sent; for real videos, PATCH them to the ids of an avatar made in HeyGen. Left
 * alone once the user has an avatar.
 */
async function seedDemoPresenter(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<void> {
  const [existing] = await tx
    .select({ id: videoPresenters.id })
    .from(videoPresenters)
    .where(
      and(
        eq(videoPresenters.companyId, companyId),
        eq(videoPresenters.userId, userId),
        isNull(videoPresenters.archivedAt),
      ),
    );

  if (existing) {
    return;
  }

  await tx.insert(videoPresenters).values({
    id: newId(),
    companyId,
    userId,
    name: 'Anas',
    avatarId: 'demo_avatar_replace_me',
    voiceId: null,
    createdBy: userId,
    updatedBy: userId,
  });
  console.log('AI avatar "Anas" for presenter videos (placeholder HeyGen ids).');
}

/**
 * Getting paid and admin, locally: a made-up Stripe account that can take payments (works with
 * STRIPE_PROVIDER=fake), so invoices show a Pay button, and Nechtr staff access (super_admin) for
 * the dev user, to try the admin app. Left alone once set.
 */
async function seedDemoPayments(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<void> {
  await tx
    .insert(paymentAccounts)
    .values({
      companyId,
      stripeAccountId: `acct_fake_demo_${companyId.slice(-12)}`,
      country: 'US',
      chargesEnabled: true,
      payoutsEnabled: true,
      detailsSubmitted: true,
      createdBy: userId,
      updatedBy: userId,
    })
    .onConflictDoNothing();
  await tx
    .update(users)
    .set({ platformRole: 'super_admin' })
    .where(and(eq(users.id, userId), isNull(users.platformRole)));
  console.log('Payments ready (made-up Stripe account) and admin access for dev:anas.');
}

/**
 * Delivery: the company's own install checklist (a copy of the built-in one to edit), so new
 * install jobs start from it. Left alone once there.
 */
async function seedDemoDelivery(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<void> {
  const [existing] = await tx
    .select({ id: checklistTemplates.id })
    .from(checklistTemplates)
    .where(eq(checklistTemplates.companyId, companyId));

  if (!existing) {
    await tx.insert(checklistTemplates).values({
      id: newId(),
      companyId,
      name: BUILT_IN_CHECKLIST.name,
      items: BUILT_IN_CHECKLIST.items,
      isDefault: true,
      createdBy: userId,
      updatedBy: userId,
    });
  }

  console.log(
    `Install checklist "${BUILT_IN_CHECKLIST.name}" (${BUILT_IN_CHECKLIST.items.length} steps); supplier orders email ${SUPPLIER_EMAIL} (worker log).`,
  );
}

/** Two service plans to sell, and two years of workmanship warranty, as the terms say. */
async function seedDemoCare(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<void> {
  await tx
    .update(companySettings)
    .set({ laborWarrantyMonths: 24 })
    .where(eq(companySettings.companyId, companyId));

  const [existing] = await tx
    .select({ id: servicePlans.id })
    .from(servicePlans)
    .where(eq(servicePlans.companyId, companyId));

  if (!existing) {
    await tx.insert(servicePlans).values([
      {
        id: newId(),
        companyId,
        name: 'Care Basic',
        description: 'One visit a year: clean, trim, re-aim and check every light.',
        visitsPerYear: 1,
        priceCents: 14900,
        createdBy: userId,
        updatedBy: userId,
      },
      {
        id: newId(),
        companyId,
        name: 'Care Plus',
        description: 'Spring and fall visits, lamps included, and a night check of the system.',
        visitsPerYear: 2,
        priceCents: 29900,
        checklist: [
          'Walk the system at night',
          'Clean lenses and clear plants and mulch',
          'Re-aim fixtures and straighten path lights',
          'Replace failed lamps (included)',
          'Check voltage at the farthest fixture on each run',
          'Check the timer and photocell; set the clock',
        ],
        createdBy: userId,
        updatedBy: userId,
      },
    ]);
  }

  console.log(
    'Service plans "Care Basic" ($149, 1 visit a year) and "Care Plus" ($299, 2 visits); 24 months workmanship warranty.',
  );
}

/**
 * A demo smart controller at the first client's property (the fake provider, so it answers in
 * development), with named zones and its place in the asset register. Left alone once the
 * company has any controller.
 */
async function seedDemoControls(
  tx: SeedTx,
  { companyId, userId }: { companyId: string; userId: string },
): Promise<void> {
  const [existing] = await tx
    .select({ id: lightingControllers.id })
    .from(lightingControllers)
    .where(eq(lightingControllers.companyId, companyId));

  if (existing) {
    return;
  }

  const [property] = await tx
    .select({ id: properties.id, customerName: customers.name })
    .from(properties)
    .innerJoin(customers, eq(customers.id, properties.customerId))
    .where(and(eq(properties.companyId, companyId), eq(customers.name, DEMO_CLIENTS[0]!.name)));

  if (!property) {
    return;
  }

  const by = { createdBy: userId, updatedBy: userId };
  // Devices link to one company at a time, so the serial is this company's own.
  const serialNumber = `FAKE-4CH-${companyId.slice(-6).toUpperCase()}`;
  const assetId = newId();
  const controllerId = newId();
  const today = new Date().toISOString().slice(0, 10);

  await tx.insert(installedAssets).values({
    id: assetId,
    companyId,
    propertyId: property.id,
    kind: 'controller',
    name: 'Demo Hub',
    label: 'Garage wall',
    serialNumber,
    installedOn: today,
    ...by,
  });
  await tx.insert(lightingControllers).values({
    id: controllerId,
    companyId,
    propertyId: property.id,
    assetId,
    provider: 'fake',
    externalId: `fake-${serialNumber.toLowerCase()}`,
    serialNumber,
    name: 'Demo Hub',
    model: 'Demo Hub',
    firmware: '1.0.0',
    timezone: 'America/Chicago',
    ...by,
  });
  await tx.insert(controllerZones).values(
    ['Front walk', 'Oak trees', 'Steps', 'Back patio'].map((name, i) => ({
      id: newId(),
      companyId,
      controllerId,
      channel: i + 1,
      name,
      dimmable: true,
      ...by,
    })),
  );

  console.log(
    `Smart controller "Demo Hub" (${serialNumber}, 4 zones) at ${property.customerName}'s: controller ${controllerId}.`,
  );
}

/** The second brand and supplier, for the marketplace. Prices already there are left alone. */
async function seedDemoMarketplace(tx: SeedTx, demoBrandId: string): Promise<void> {
  await tx.insert(fixtureBrands).values({ id: newId(), name: SECOND_BRAND }).onConflictDoNothing();
  await tx
    .insert(suppliers)
    .values({
      id: newId(),
      name: SECOND_SUPPLIER,
      orderEmail: 'orders@coast-wholesale.example',
      description: 'Coastal and dock lighting, ships across the Gulf states.',
      minOrderCents: 25000,
    })
    .onConflictDoNothing();

  const [brand] = await tx.select().from(fixtureBrands).where(eq(fixtureBrands.name, SECOND_BRAND));
  const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.name, SECOND_SUPPLIER));

  for (const fixture of SECOND_FIXTURES) {
    await tx
      .insert(fixtures)
      .values({
        ...fixture,
        id: newId(),
        brandId: brand!.id,
        warrantyMonths: FIXTURE_WARRANTY_MONTHS,
      })
      .onConflictDoNothing();
  }

  const brandIds = [demoBrandId, brand!.id];
  const lights = await tx
    .select({ id: fixtures.id, model: fixtures.model })
    .from(fixtures)
    .where(inArray(fixtures.brandId, brandIds));
  const parts = await tx
    .select({ id: accessories.id, model: accessories.model })
    .from(accessories)
    .where(inArray(accessories.brandId, brandIds));

  for (const { model, ...price } of SECOND_PRICES) {
    const fixtureId = lights.find((row) => row.model === model)?.id ?? null;
    const accessoryId = parts.find((row) => row.model === model)?.id ?? null;

    await tx
      .insert(supplierItems)
      .values({
        ...price,
        id: newId(),
        supplierId: supplier!.id,
        fixtureId,
        accessoryId,
        sku: `DCW-${model}`,
      })
      .onConflictDoNothing();
  }

  console.log(
    `Marketplace: brand "${SECOND_BRAND}" and supplier "${SECOND_SUPPLIER}" to compare with.`,
  );
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The development seed does not run in production');
  }

  const url = process.env.DATABASE_SYSTEM_URL;

  if (!url) {
    throw new Error('DATABASE_SYSTEM_URL is required (see .env.example)');
  }

  const pool = new pg.Pool({ connectionString: url, max: 1 });
  const db = drizzle(pool);

  try {
    await db.transaction(async (tx) => {
      await tx.insert(fixtureBrands).values({ id: newId(), name: BRAND }).onConflictDoNothing();

      const [brand] = await tx.select().from(fixtureBrands).where(eq(fixtureBrands.name, BRAND));

      for (const fixture of FIXTURES) {
        await tx
          .insert(fixtures)
          .values({
            ...fixture,
            id: newId(),
            brandId: brand!.id,
            warrantyMonths: FIXTURE_WARRANTY_MONTHS,
          })
          .onConflictDoUpdate({
            target: [fixtures.brandId, fixtures.model],
            set: {
              aliases: (fixture.aliases ?? []).map(normalizePhrase),
              minVoltage: fixture.minVoltage ?? null,
              maxVoltage: fixture.maxVoltage ?? null,
              warrantyMonths: FIXTURE_WARRANTY_MONTHS,
            },
          });
      }

      for (const accessory of ACCESSORIES) {
        await tx
          .insert(accessories)
          .values({
            ...accessory,
            aliases: (accessory.aliases ?? []).map(normalizePhrase),
            id: newId(),
            brandId: brand!.id,
            warrantyMonths: accessoryWarranty(accessory.kind),
          })
          .onConflictDoUpdate({
            target: [accessories.brandId, accessories.model],
            set: {
              tapsV: accessory.tapsV ?? null,
              gaugeAwg: accessory.gaugeAwg ?? null,
              warrantyMonths: accessoryWarranty(accessory.kind),
            },
          });
      }

      const parts = await tx
        .select({ id: accessories.id, model: accessories.model })
        .from(accessories)
        .where(eq(accessories.brandId, brand!.id));
      const partIds = new Map(parts.map((part) => [part.model, part.id]));

      for (const { accessoryModel, ...rule } of RULES) {
        const [existing] = await tx
          .select({ id: bundleRules.id })
          .from(bundleRules)
          .where(and(isNull(bundleRules.companyId), eq(bundleRules.name, rule.name)));

        if (!existing) {
          await tx
            .insert(bundleRules)
            .values({ ...rule, id: newId(), accessoryId: partIds.get(accessoryModel)! });
        }
      }

      await tx
        .insert(suppliers)
        .values({ id: newId(), name: SUPPLIER, orderEmail: SUPPLIER_EMAIL })
        .onConflictDoNothing();
      // Seeded before supplier orders existed: give it an address to email orders to.
      await tx
        .update(suppliers)
        .set({ orderEmail: SUPPLIER_EMAIL })
        .where(and(eq(suppliers.name, SUPPLIER), isNull(suppliers.orderEmail)));

      const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.name, SUPPLIER));
      const priced = await tx
        .select({ fixtureId: supplierItems.fixtureId, accessoryId: supplierItems.accessoryId })
        .from(supplierItems)
        .where(eq(supplierItems.supplierId, supplier!.id));
      const alreadyPriced = new Set(priced.map((row) => row.fixtureId ?? row.accessoryId));
      const items = await tx
        .select({ id: fixtures.id, model: fixtures.model })
        .from(fixtures)
        .where(eq(fixtures.brandId, brand!.id));

      for (const [kind, list] of [
        ['fixture', items],
        ['accessory', parts],
      ] as const) {
        for (const item of list) {
          const price = PRICES[item.model];

          if (price === undefined || alreadyPriced.has(item.id)) {
            continue;
          }

          await tx.insert(supplierItems).values({
            id: newId(),
            supplierId: supplier!.id,
            fixtureId: kind === 'fixture' ? item.id : null,
            accessoryId: kind === 'accessory' ? item.id : null,
            sku: `DLS-${item.model.slice(5)}`,
            unitPriceCents: price,
          });
        }
      }

      const rows = await tx
        .select({ id: fixtures.id, model: fixtures.model })
        .from(fixtures)
        .where(and(eq(fixtures.brandId, brand!.id)));

      console.log(`Catalog brand "${BRAND}" has ${rows.length} fixtures:`);

      for (const row of rows) {
        console.log(`  ${row.model}  ${row.id}`);
      }

      console.log(
        `${parts.length} accessories, ${RULES.length} default bundle rules, supplier "${SUPPLIER}".`,
      );

      await seedDemoMarketplace(tx, brand!.id);

      const demo = await seedDemoCompany(tx);

      await seedDemoProposal(tx, demo, supplier!.id);
      await seedDemoSurvey(tx, demo, brand!.id);
      await seedDemoLeads(tx, demo);
      await seedDemoPresenter(tx, demo);
      await seedDemoPayments(tx, demo);
      await seedDemoDelivery(tx, demo);
      await seedDemoCare(tx, demo);
      await seedDemoControls(tx, demo);
    });
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
