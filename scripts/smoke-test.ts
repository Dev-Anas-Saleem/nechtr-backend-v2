/**
 * Walks the whole flow against a running API and worker, the way the app will: sign in, create a
 * company, invite a teammate who joins through the emailed link, a client and their property, a project, upload a photo, place fixtures, request a render, wait for it, read the
 * notification; then make design videos from the render (a lights-on motion clip and an AI avatar
 * presenting it); then build a parts list (BOM) from the design, add to it by voice, teach a
 * nickname, and price it with a supplier; then set company pricing, move the project stage, make
 * a branded PDF, email it to the client through a secure link and open that link as the client;
 * then survey the site, wire it, check voltage drop, apply the fix and put the cable and
 * transformer on the BOM; then draw the top-down lighting plan, send its lengths to the survey and
 * print the installer plan; then write a proposal with good, better and best options, send it, and
 * sign it as the client; then get paid: invoice the deposit and pay it online as the client
 * (Stripe test webhooks); then deliver: order the parts from the suppliers, run the install job,
 * do the night walkthrough and the client's sign-off, make the handover pack, and record the
 * final invoice it drafts paid by check; then restock the shop from the marketplace: compare two
 * suppliers' prices, fill one cart from both and check out into an order for each; then keep the client: read the asset register made at
 * sign-off, sell a service plan, run a maintenance visit (checklist, work log, a warranty claim)
 * and make its report; then link the client's smart controller (fake provider), switch its zones
 * remotely, give it a sunset schedule and preview it; then take a lead from a website form, book a night demo, convert the lead
 * into a client and project, and read the team calendar feed; then report the render to Nechtr, and
 * delete a second person's account and the company they own.
 * Prints each step.
 *
 *   npm run smoke                       # uses a generated test image
 *   npm run smoke -- path/to/yard.jpg   # uses your own JPEG
 *
 * Needs AUTH_MODE=dev on the API (the default in .env.example) and the seeded demo catalog,
 * bundle rules and supplier (npm run db:seed). No paid keys: fake renders and videos
 * (RENDER_PROVIDER, VIDEO_PROVIDER, AVATAR_PROVIDER and STRIPE_PROVIDER=fake), the rule-based voice parser. API_URL defaults to http://localhost:3000.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { loadDotEnv } from '../src/config/dotenv.js';

// The webhook secret the API checks; .env is shared with the API locally.
loadDotEnv();

const API = process.env.API_URL ?? 'http://localhost:3000';
const uid = `smoke-${randomUUID().slice(0, 8)}`;
const auth = { Authorization: `Bearer dev:${uid}:${uid}@example.com` };
let companyId = '';

// Responses are read loosely here; the API's types live in the OpenAPI document.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, extra: Json = {}): Promise<Json> {
  const text = await callText(method, path, body, extra);

  return (text ? JSON.parse(text) : {}) as Json;
}

async function callText(
  method: string,
  path: string,
  body?: unknown,
  extra: Json = {},
): Promise<string> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...auth,
      ...(companyId && { 'X-Company-Id': companyId }),
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...extra,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();

  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}\n${text}`);
  }

  return text;
}

function step(title: string, detail = ''): void {
  console.log(`\n✓ ${title}${detail ? `\n  ${detail}` : ''}`);
}

/** A tiny valid JPEG (8x8, grey), used when no photo is given. */
const SAMPLE_JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAAIAAgDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKAP/9k=',
  'base64',
);

async function main(): Promise<void> {
  const photo = process.argv[2] ? readFileSync(process.argv[2]) : SAMPLE_JPEG;

  await call('GET', '/health/ready');
  step('API is up', API);

  const company = await call('POST', '/v1/companies', { name: 'Smoke Test Lighting' });

  companyId = company.id;
  step('Signed in and created a company', `user ${uid}, company ${companyId}`);
  await inviteTeammate();
  await allowAiServices();

  const customer = await call('POST', '/v1/customers', {
    name: 'Pat Johnson',
    email: 'pat@example.com',
    phone: '+15125550100',
    property: { label: 'Home', addressLine1: '12 Oak Lane', city: 'Austin', region: 'TX' },
  });
  const property = customer.properties[0] as Json;

  step('Added a client and their property', `${customer.name}, ${property.formattedAddress}`);

  const project = await call('POST', '/v1/projects', {
    name: 'Johnson residence',
    propertyId: property.id,
  });
  const scene = await call('POST', `/v1/projects/${project.id}/scenes`, { name: 'Front yard' });

  step('Created a project and a scene', `project ${project.id}, scene ${scene.id}`);

  const { media, upload } = await call('POST', `/v1/projects/${project.id}/media/uploads`, {
    contentType: 'image/jpeg',
    byteSize: photo.byteLength,
    filename: 'yard.jpg',
  });
  const put = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: photo });

  if (!put.ok) {
    throw new Error(`Upload to storage failed: ${put.status} ${await put.text()}`);
  }

  await call('POST', `/v1/projects/${project.id}/media/${media.id}/complete`);
  await call('PUT', `/v1/projects/${project.id}/scenes/${scene.id}/photo`, {
    mediaId: media.id,
    version: scene.version,
  });
  step('Uploaded the photo to storage and set it on the scene', `media ${media.id}`);

  const catalog = await call('GET', '/v1/catalog/fixtures?limit=10');

  if (catalog.items.length < 2) {
    throw new Error('The catalog is empty. Run: npm run db:seed');
  }

  const [first, second] = catalog.items as Json[];

  await call('POST', `/v1/projects/${project.id}/scenes/${scene.id}/placements`, {
    fixtureId: first!.id,
    x: 0.3,
    y: 0.75,
    aimDeg: 0,
    label: 'Oak tree',
  });
  await call('POST', `/v1/projects/${project.id}/scenes/${scene.id}/placements`, {
    fixtureId: second!.id,
    x: 0.65,
    y: 0.85,
  });
  step('Placed 2 fixtures', `${first!.name}; ${second!.name}`);

  const requested = await call(
    'POST',
    `/v1/projects/${project.id}/scenes/${scene.id}/renders`,
    undefined,
    { 'Idempotency-Key': randomUUID() },
  );

  step('Requested a night render', `render ${requested.render.id}, job ${requested.job.id}`);

  let render: Json = requested.render;
  const deadline = Date.now() + 5 * 60_000;

  while (!['succeeded', 'failed'].includes(render.status) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    render = await call('GET', `/v1/projects/${project.id}/renders/${render.id}`);
    process.stdout.write(`  … ${render.status}\n`);
  }

  if (render.status !== 'succeeded') {
    throw new Error(`The render did not succeed:\n${JSON.stringify(render, null, 2)}`);
  }

  step('Render finished', `image: ${render.output.url}`);

  const notification = await waitForNotification(render.id as string);

  step('Notification arrived', `"${notification.title}" (${notification.type})`);

  const history = await call('GET', `/v1/audit-events?projectId=${project.id}&limit=50`);

  step(
    'Audit history of the project',
    (history.items as Json[])
      .map((e) => e.action)
      .reverse()
      .join(', '),
  );

  await designVideos(project.id as string, render.id as string);

  const bom = await voiceToBom(project.id as string);

  await siteSurvey(project.id as string, bom.id);
  await lightingPlan(project.id as string, scene.id as string);
  await foundation(project.id as string, customer.name as string);
  const proposalId = await proposal(project.id as string, bom);

  const depositPaid = await gettingPaid(project.id as string, proposalId);

  await delivery(project.id as string, proposalId, depositPaid);
  await marketplace();
  await clientCare(project.id as string);
  await smartControls(project.id as string);
  await companyCam(project.id as string);
  await leadsAndBooking();
  await storeRules(project.id as string, render.id as string);
  console.log('\nAll steps passed.');
}

/** Reads what each AI feature sends and to whom, and allows it, as a person does in the app. */
async function allowAiServices(): Promise<void> {
  const list = (await call('GET', '/v1/me/ai-permissions')) as unknown as Json[];

  for (const item of list) {
    await call('POST', `/v1/me/ai-permissions/${item.feature}/allow`, {
      disclosureVersion: item.disclosureVersion,
    });
  }

  step(
    'Allowed the outside AI services',
    list
      .map(
        (item) =>
          `${item.title}: ${(item.recipients as Json[]).map((recipient) => recipient.name).join(', ')}`,
      )
      .join('\n  '),
  );
}

/**
 * Design videos from the finished render: a motion clip where the lights come on, then the
 * company's AI avatar presenting the design, with the script previewed first. Each ends with a
 * notification, like renders.
 */
async function designVideos(projectId: string, renderId: string): Promise<void> {
  const motion = await call(
    'POST',
    `/v1/projects/${projectId}/videos`,
    { renderId, kind: 'motion', style: 'lights_on' },
    { 'Idempotency-Key': randomUUID() },
  );

  step('Requested a lights-on design video', `video ${motion.video.id}, job ${motion.job.id}`);

  const clip = await waitForVideo(projectId, motion.video.id as string);

  step('Design video finished', `${clip.output.contentType}: ${clip.output.url}`);

  const clipNotice = await waitForNotification(clip.id as string, 'videoId');

  step('Notification arrived', `"${clipNotice.title}" (${clipNotice.type})`);

  const presenter = await call('POST', '/v1/video-presenters', {
    name: 'Smoke Rep',
    avatarId: 'demo_avatar_replace_me',
  });

  step(
    'Added an AI avatar for the company',
    `${presenter.name} (HeyGen avatar ${presenter.avatarId})`,
  );

  const preview = await call('GET', `/v1/projects/${projectId}/videos/script?renderId=${renderId}`);

  step('Previewed the presenter script', `"${preview.script}"`);

  const presented = await call('POST', `/v1/projects/${projectId}/videos`, {
    renderId,
    kind: 'presenter',
    script: preview.script,
  });
  const talk = await waitForVideo(projectId, presented.video.id as string);

  step('Presenter video finished', `${talk.presenter.name}: ${talk.output.url}`);

  const talkNotice = await waitForNotification(talk.id as string, 'videoId');

  step('Notification arrived', `"${talkNotice.title}" (${talkNotice.type})`);
}

async function waitForVideo(projectId: string, videoId: string): Promise<Json> {
  let video: Json = { status: 'queued' };
  const deadline = Date.now() + 15 * 60_000;

  while (!['succeeded', 'failed'].includes(video.status) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    video = await call('GET', `/v1/projects/${projectId}/videos/${videoId}`);
    process.stdout.write(`  … ${video.status}\n`);
  }

  if (video.status !== 'succeeded') {
    const hint =
      video.error?.code === 'provider_not_configured'
        ? '\nFor a local run without keys, set VIDEO_PROVIDER=fake and AVATAR_PROVIDER=fake in .env and restart the worker.'
        : '';

    throw new Error(`The video did not succeed:\n${JSON.stringify(video, null, 2)}${hint}`);
  }

  return video;
}

/**
 * Site survey: measurements, the outlet, a transformer and two wire runs, one of them too long for
 * the 12 V tap. The voltage-drop check flags it, applying the suggestion fixes it, and the BOM
 * gets cable by gauge and the transformer from the survey.
 */
async function siteSurvey(projectId: string, bomId: string): Promise<void> {
  const base = `/v1/projects/${projectId}/survey`;
  const survey = await call('POST', base, {
    visitDate: new Date().toISOString().slice(0, 10),
    soilType: 'clay',
    hasIrrigation: true,
    obstacles: 'Oak roots along the walk',
  });

  await call('POST', `${base}/areas`, {
    name: 'Front walk',
    kind: 'walkway',
    lengthFt: 40,
    widthFt: 4,
  });
  await call('POST', `${base}/areas`, { name: 'Back oaks', kind: 'tree', heightFt: 35 });

  const outlet = await call('POST', `${base}/power-sources`, {
    label: 'Garage outlet',
    kind: 'outlet',
    circuitAmps: 20,
    gfci: true,
    weatherproofCover: true,
  });

  step('Started the site survey', `survey ${survey.id}: 2 measured areas, ${outlet.label}`);

  const [model] = (await call('GET', '/v1/catalog/accessories?q=DEMO-TX-300')).items as Json[];
  const [path] = (await call('GET', '/v1/catalog/fixtures?q=DEMO-PATH-1')).items as Json[];
  const [spot] = (await call('GET', '/v1/catalog/fixtures?q=DEMO-SPOT-35')).items as Json[];

  if (!model || !path || !spot) {
    throw new Error('Demo transformer or fixtures missing. Run npm run db:seed first.');
  }

  const transformer = await call('POST', `${base}/transformers`, {
    label: 'T1 by the garage',
    accessoryId: model.id,
    powerSourceId: outlet.id,
  });

  await call('POST', `${base}/wire-runs`, {
    label: 'Front walk',
    transformerId: transformer.id,
    gaugeAwg: 12,
    tapV: 12,
    fixtures: [25, 10, 10, 10].map((distanceFt) => ({ fixtureId: path.id, distanceFt })),
  });
  await call('POST', `${base}/wire-runs`, {
    label: 'Back oaks',
    transformerId: transformer.id,
    gaugeAwg: 12,
    tapV: 12,
    fixtures: [220, 15, 15, 15, 15, 15].map((distanceFt, i) => ({
      fixtureId: spot.id,
      distanceFt,
      label: `Oak uplight ${i + 1}`,
    })),
  });
  step(
    'Added a transformer and 2 wire runs',
    `${transformer.accessoryName}, ${transformer.capacityW} W, taps ${transformer.tapsV.join('/')} V`,
  );

  const check = await call('GET', `${base}/electrical-check`);

  step(
    `Voltage-drop check: ${check.ok ? 'ok' : 'needs a fix'}`,
    [
      ...(check.runs as Json[]).map(
        (run) =>
          `${run.label}: ${run.cableFt} ft, ${run.amps} A, lowest ${run.lowestVoltage} V` +
          (run.suggestion ? ` → ${run.suggestion.summary}` : ''),
      ),
      ...(check.issues as Json[]).map((issue) => `${issue.severity}: ${issue.message}`),
    ].join('\n  '),
  );

  if (check.ok) {
    throw new Error('Expected the long back run to fail the check');
  }

  const fixed = await call('POST', `${base}/electrical-check/apply`, {});

  if (!fixed.ok) {
    throw new Error(`Still failing after the fix: ${JSON.stringify(fixed.issues)}`);
  }

  step(
    'Applied the suggestions, check passes',
    (fixed.transformers as Json[])
      .map((t) => `${t.label}: ${t.loadW} W of ${t.capacityW} W (${t.loadPercent}%)`)
      .join('\n  '),
  );

  const bom = await call('POST', `/v1/projects/${projectId}/boms/${bomId}/sync-survey`);

  step(
    'Put the survey cable and transformer on the BOM (rule-based ones drop off)',
    lines({ lines: (bom.lines as Json[]).filter((line) => line.source === 'survey') }),
  );

  const done = await call('PATCH', base, { version: 1, status: 'completed' });

  step('Marked the site visit done', `completed at ${done.completedAt}`);
}

/**
 * Lighting plan: a blank grid in feet, the transformer, a zone, and the front walk run drawn with
 * four path lights plus the fixture already placed on the photo, linked to it. The plan measures
 * the run, sends the lengths to the survey, the check gives each fixture's voltage, and the worker
 * prints the installer plan.
 */
async function lightingPlan(projectId: string, sceneId: string): Promise<void> {
  const base = `/v1/projects/${projectId}/plan`;
  const survey = await call('GET', `/v1/projects/${projectId}/survey`);
  const transformer = (survey.transformers as Json[])[0]!;
  const front = (survey.wireRuns as Json[]).find((run) => run.label === 'Front walk')!;
  const pathLight = (front.fixtures as Json[])[0]!.fixtureId as string;
  const plan = await call('POST', base, { width: 200, height: 150, northDeg: 0 });

  await call('POST', `${base}/markers`, {
    kind: 'transformer',
    transformerId: transformer.id,
    x: 10,
    y: 60,
  });
  await call('POST', `${base}/markers`, {
    kind: 'note',
    x: 40,
    y: 80,
    label: 'Bore under the walk',
  });
  await call('POST', `${base}/zones`, {
    name: 'Front walk',
    color: '#2E7D32',
    points: [
      { x: 30, y: 52 },
      { x: 90, y: 52 },
      { x: 90, y: 70 },
      { x: 30, y: 70 },
    ],
  });

  let drawn = await call('POST', `${base}/runs`, {
    wireRunId: front.id,
    path: [{ x: 80, y: 60 }],
  });
  const runId = (drawn.runs as Json[])[0]!.id as string;

  for (const [i, x] of [35, 45, 55, 65].entries()) {
    drawn = await call('POST', `${base}/fixtures`, {
      fixtureId: pathLight,
      x,
      y: 62,
      label: `Path ${i + 1}`,
      runId,
    });
  }

  const placements = (await call(
    'GET',
    `/v1/projects/${projectId}/scenes/${sceneId}/placements`,
  )) as unknown as Json[];
  const placement = placements[0];

  if (placement) {
    drawn = await call('POST', `${base}/fixtures`, {
      fixtureId: placement.fixture.id,
      x: 80,
      y: 66,
      aimDeg: 0,
      riseFt: 2,
      label: placement.label ?? 'From the photo',
      runId,
      placementIds: [placement.id],
    });
  }

  const run = (drawn.runs as Json[])[0]!;

  step(
    'Drew the lighting plan',
    [
      `plan ${plan.id}: ${drawn.base.widthFt} × ${drawn.base.heightFt} ft, ${drawn.totals.fixtures} fixtures, ${drawn.zones[0].areaSqFt} sq ft zone`,
      `${run.label}: drawn ${run.cableFt} ft, survey has ${run.surveyCableFt} ft`,
      ...(drawn.issues as Json[]).map((issue) => `${issue.severity}: ${issue.message}`),
    ].join('\n  '),
  );

  const synced = await call('POST', `${base}/sync-survey`, {});
  const fixtures = synced.plan.fixtures as Json[];

  if (synced.synced.length !== 1 || !synced.plan.runs[0].inSync) {
    throw new Error(`The plan did not sync: ${JSON.stringify(synced.skipped)}`);
  }

  step(
    "Sent the plan's lengths to the survey; voltages from the check",
    fixtures
      .map(
        (f) =>
          `${f.label}: ${f.electrical ? `${f.electrical.voltage} V (${f.electrical.status})` : 'no voltage'}` +
          (f.placementIds.length ? ' [on the photo]' : ''),
      )
      .join('\n  '),
  );

  const requested = await call('POST', `${base}/pdf`, undefined, {
    'Idempotency-Key': randomUUID(),
  });

  for (let i = 0; i < 30; i++) {
    const document = await call('GET', `/v1/documents/${requested.document.id}`);

    if (document.status === 'ready') {
      step('Printed the installer plan', `${document.pageCount} page(s): ${document.downloadUrl}`);

      return;
    }

    if (document.status === 'failed') {
      throw new Error(`The plan PDF failed: ${JSON.stringify(document.error)}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error('The plan PDF was not ready within 30 s. Is the worker running?');
}

/** Voice-to-BOM: a BOM from the design, a spoken list, a correction, and supplier pricing. */
async function voiceToBom(projectId: string): Promise<{ id: string; quote: Json }> {
  const bom = await call('POST', `/v1/projects/${projectId}/boms`, { name: 'Front yard parts' });
  const bomPath = `/v1/projects/${projectId}/boms/${bom.id}`;

  step('Started a BOM from the design (bundle rules add the accessories)', lines(bom));

  const transcript =
    'Okay so we need six mushroom lights, four brass bullets and two wall washers. ' +
    'Also two of the big brass ones';
  const requested = await call(
    'POST',
    `${bomPath}/voice`,
    { transcript },
    {
      'Idempotency-Key': randomUUID(),
    },
  );

  step('Sent a spoken parts list', `"${transcript}"`);

  let capture: Json = requested.capture;

  for (let i = 0; i < 30 && capture.status === 'parsing'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    capture = await call('GET', `${bomPath}/voice/${capture.id}`);
  }

  if (capture.status !== 'ready') {
    throw new Error(`The spoken list was not read:\n${JSON.stringify(capture, null, 2)}`);
  }

  step(
    `Read it with the ${capture.parser} parser and matched each item`,
    (capture.items as Json[])
      .map((item) => {
        const top = item.matches[0];

        return top
          ? `${item.quantity} × "${item.phrase}" → ${top.fixture.name} (${top.confidence}, ${top.reason})`
          : `${item.quantity} × "${item.phrase}" → no match`;
      })
      .join('\n  '),
  );

  // "The big brass ones" is what this crew calls the wide bullet: pick it by hand.
  const wide = await call('GET', '/v1/catalog/fixtures?q=DEMO-SPOT-60');

  if (!wide.items[0]) {
    throw new Error('The demo catalog is missing. Run: npm run db:seed');
  }

  const choices = (capture.items as Json[]).flatMap((item) => {
    if (item.phrase.includes('big brass')) {
      return [{ index: item.index, fixtureId: wide.items[0].id, quantity: item.quantity }];
    }

    const top = item.matches[0];

    return top && top.confidence !== 'low'
      ? [{ index: item.index, fixtureId: top.fixture.id, quantity: item.quantity }]
      : [];
  });
  const applied = await call('POST', `${bomPath}/voice/${capture.id}/apply`, { items: choices });

  step(
    'Confirmed the items; the correction became a company nickname',
    `learned: ${(applied.learnedNicknames as string[]).join(', ') || 'nothing'}\n  ${lines(applied.bom)}`,
  );

  const again = await call('POST', '/v1/bom/match', { phrases: ['big brass ones'] });

  step(
    'The nickname now matches straight away',
    `"big brass ones" → ${again[0].matches[0].fixture.name} (${again[0].matches[0].reason})`,
  );

  const suppliers = (await call('GET', '/v1/suppliers')) as unknown as Json[];
  const supplier = suppliers.find((s) => s.name === 'Demo Lighting Supply');

  if (!supplier) {
    throw new Error('The demo supplier is missing. Run: npm run db:seed');
  }

  await call('PUT', `/v1/company-suppliers/${supplier.id}`, {
    accountNumber: 'SMOKE-1',
    discountPct: 10,
    preferred: true,
  });

  const [quote] = (await call('GET', `${bomPath}/pricing`)) as unknown as Json[];

  step(
    `Priced it with ${quote!.supplier.name} at 10% off`,
    `list ${money(quote!.listSubtotalCents)}, net ${money(quote!.subtotalCents)} ` +
      `${quote!.supplier.currency}, ${quote!.missingLineIds.length} line(s) without a price`,
  );

  const csv = await callText('GET', `${bomPath}/export.csv?supplierId=${supplier.id}`);

  step('Exported the order CSV', csv.trim().split('\r\n').slice(0, 4).join('\n  ') + '\n  …');

  return { id: bom.id as string, quote: quote! };
}

/**
 * Phase 4: company pricing, the project stage, a branded PDF, and sending it to the client through
 * a secure link that works without signing in.
 */
async function foundation(projectId: string, clientName: string): Promise<void> {
  const current = await call('GET', '/v1/companies/current/settings');
  const settings = await call('PATCH', '/v1/companies/current/settings', {
    version: current.version,
    laborRateCents: 8500,
    markupPercent: 35,
    taxRatePercent: 8.25,
    depositPercent: 50,
    warrantyTerms: 'Fixtures: lifetime. Transformer: 10 years. Labor: 2 years.',
    contactEmail: 'office@smoke-lighting.example',
  });

  step(
    'Set the company pricing',
    `labor ${money(settings.laborRateCents)}/h, markup ${settings.markupPercent}%, ` +
      `tax ${settings.taxRatePercent}%, deposit ${settings.depositPercent}%`,
  );

  const project = await call('GET', `/v1/projects/${projectId}`);
  const proposed = await call('PATCH', `/v1/projects/${projectId}`, {
    version: project.version,
    stage: 'proposed',
  });

  step('Moved the project stage', `${project.stage} → ${proposed.stage} (a domain event)`);

  const requested = await call(
    'POST',
    `/v1/projects/${projectId}/documents`,
    { kind: 'project_summary' },
    { 'Idempotency-Key': randomUUID() },
  );
  let document: Json = requested.document;

  for (let i = 0; i < 30 && document.status === 'pending'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    document = await call('GET', `/v1/documents/${document.id}`);
  }

  if (document.status !== 'ready') {
    throw new Error(`The PDF was not made:\n${JSON.stringify(document, null, 2)}`);
  }

  const pdf = await fetch(document.downloadUrl);
  const bytes = new Uint8Array(await pdf.arrayBuffer());

  if (!pdf.ok || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
    throw new Error(`The PDF did not download: ${pdf.status}`);
  }

  step(
    'The worker made a branded PDF and stored it',
    `"${document.title}", ${document.pageCount} page(s), ${bytes.byteLength} bytes, sha256 ${String(document.sha256).slice(0, 12)}…`,
  );

  const sent = await call('POST', `/v1/documents/${document.id}/send`, {
    channel: 'email',
    note: 'Great meeting you tonight!',
  });
  let message: Json = sent.message;

  for (let i = 0; i < 30 && message.status === 'queued'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    message = await call('GET', `/v1/messages/${message.id}`);
  }

  if (message.status !== 'sent') {
    throw new Error(`The email did not go out:\n${JSON.stringify(message, null, 2)}`);
  }

  step(
    `Emailed ${clientName} a secure link (EMAIL_PROVIDER=log prints it in the worker log)`,
    `to ${message.recipient}: "${message.subject}"`,
  );

  // The homeowner's side: no sign-in, only the link.
  const opened = await fetch(sent.link.url, { headers: { Accept: 'application/json' } });
  const view = (await opened.json()) as Json;

  if (!opened.ok) {
    throw new Error(`The client link did not open: ${opened.status} ${JSON.stringify(view)}`);
  }

  step(
    'Opened the link as the homeowner, without signing in',
    `${view.company.name} → "${view.document.title}" for ${view.clientName}`,
  );

  for (let i = 0; i < 30; i++) {
    const page = await call('GET', '/v1/notifications');
    const found = (page.items as Json[]).find((n) => n.data.linkId === sent.link.id);

    if (found) {
      step('The sender was told the client opened it', `"${found.title}"`);
      console.log(
        `\n  Open the PDF in your browser (until ${new Date(sent.link.expiresAt).toDateString()}):\n  ${sent.link.url}`,
      );

      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error('No "opened your link" notification within 30 s. Is the worker running?');
}

/**
 * Phase 5: a proposal with good, better and best options, sent to the client, who opens it,
 * chooses an option and signs without signing in; then the signed copy, the project won and the
 * sender told.
 */
async function proposal(projectId: string, bom: { id: string; quote: Json }): Promise<string> {
  // Parts no supplier prices would be left out of the price, so sending refuses them; price the
  // BOM by hand in that case.
  const parts =
    bom.quote.missingLineIds.length === 0
      ? { bomId: bom.id }
      : { bomId: bom.id, materialCostCents: bom.quote.subtotalCents as number };
  const draft = await call('POST', `/v1/projects/${projectId}/proposals`, {
    intro: 'Thanks for walking the yard with us tonight. Here are three ways to light it.',
    options: [
      {
        name: 'Good',
        description: 'The front of the house and the walkway.',
        ...parts,
        laborHours: 6,
      },
      {
        name: 'Better',
        description: 'Adds the two oaks and the driveway, with a smart timer.',
        ...parts,
        laborHours: 9,
        discountCents: 10_000,
      },
      {
        name: 'Best',
        description: 'The whole property, front and back, with zones on an app.',
        materialCostCents: Math.round((bom.quote.subtotalCents as number) * 1.8),
        laborHours: 14,
      },
    ],
    recommendedOption: 1,
  });

  step(
    `Wrote proposal ${draft.number} with good, better and best options`,
    (draft.options as Json[])
      .map(
        (o) =>
          `${o.name}${o.recommended ? ' (recommended)' : ''}: total ${money(o.price.totalCents)}, deposit ${money(o.price.depositCents)}`,
      )
      .join('\n  '),
  );

  const sent = await call('POST', `/v1/proposals/${draft.id}/send`, {
    channel: 'email',
    note: 'Pick the one you like and sign right on your phone.',
  });
  let message: Json = sent.message;
  let document: Json = sent.document;

  for (let i = 0; i < 30 && (message.status === 'queued' || document.status === 'pending'); i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    message = await call('GET', `/v1/messages/${message.id}`);
    document = await call('GET', `/v1/documents/${document.id}`);
  }

  if (message.status !== 'sent' || document.status !== 'ready') {
    throw new Error(
      `The proposal did not go out:\n${JSON.stringify({ message, document }, null, 2)}`,
    );
  }

  const project = await call('GET', `/v1/projects/${projectId}`);

  step(
    'Sent it: prices frozen, PDF made, emailed a link to sign',
    `"${message.subject}" to ${message.recipient}\n  PDF: ${document.pageCount} page(s), sha256 ${String(document.sha256).slice(0, 12)}…, project stage ${project.stage}`,
  );

  // The homeowner's side: only the link.
  const token = String(sent.link.url).split('/').pop()!;
  const view = await publicCall('GET', `/v1/public/links/${token}/proposal`);
  const better = (view.options as Json[]).find((o) => o.recommended)!;

  step(
    'Opened it as the homeowner: options and prices, no costs or markup',
    `${view.company.name}, proposal ${view.number} for ${view.clientName}, ${(view.options as Json[]).length} options`,
  );

  const signed = await publicCall('POST', `/v1/public/links/${token}/proposal/sign`, {
    optionId: better.id,
    signerName: view.clientName ?? 'Pat Johnson',
    agree: true,
  });

  step(
    `The homeowner chose "${better.name}" and signed`,
    `status ${signed.status}, signed by ${signed.signerName} at ${signed.signedAt}`,
  );

  const signature = await call('GET', `/v1/proposals/${draft.id}/signature`);
  const accepted = await call('GET', `/v1/proposals/${draft.id}`);
  let copy: Json = await call('GET', `/v1/documents/${accepted.signedDocumentId}`);

  for (let i = 0; i < 30 && copy.status === 'pending'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    copy = await call('GET', `/v1/documents/${copy.id}`);
  }

  if (copy.status !== 'ready') {
    throw new Error(`The signed copy was not made:\n${JSON.stringify(copy, null, 2)}`);
  }

  const won = await call('GET', `/v1/projects/${projectId}`);

  step(
    'The signed copy has the signature certificate, and the project is won',
    `${copy.pageCount} page(s) (the proposal had ${document.pageCount}); signed PDF sha256 ${signature.documentSha256.slice(0, 12)}… from ${signature.ipAddress}; project stage ${won.stage}`,
  );

  for (let i = 0; i < 30; i++) {
    const page = await call('GET', '/v1/notifications');
    const found = (page.items as Json[]).find(
      (n) => n.type === 'proposal.signed' && n.data.proposalId === draft.id,
    );

    if (found) {
      step('The sender was told', `"${found.title}": ${found.body}`);
      console.log(
        `\n  The client's link now opens their signed copy (it lasts a year):\n  ${sent.link.url}`,
      );

      return draft.id as string;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error('No "signed proposal" notification within 30 s. Is the worker running?');
}

/**
 * Getting paid: the company's free trial and usage, setting up its Stripe account, the deposit
 * invoice of the signed proposal emailed to the client, the client paying it online, and the
 * balance paid by check. With STRIPE_PROVIDER=fake nothing is charged: Stripe's side (account
 * verified, payment made) is sent as signed test webhooks.
 */
async function gettingPaid(projectId: string, proposalId: string): Promise<boolean> {
  const subscription = await call('GET', '/v1/billing/subscription');

  step(
    `On the free trial of the ${subscription.plan.name} plan`,
    `until ${subscription.trialEndsAt}; this month: ${(subscription.usage as Json[])
      .map((u) => `${u.used}/${u.limit ?? '∞'} ${u.metric}s`)
      .join(', ')}`,
  );

  const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET ?? process.env.STRIPE_WEBHOOK_SECRET;
  let onboarding: Json;

  try {
    onboarding = await call('POST', '/v1/payments/account/onboarding');
  } catch (error) {
    step('Skipped online payments', `${String(error).split('\n')[0]} (set STRIPE_PROVIDER=fake)`);

    return false;
  }

  const account = await call('GET', '/v1/payments/account');

  step('Started Stripe setup for the company', `${account.stripeAccountId}: ${onboarding.url}`);

  if (!secret) {
    throw new Error('Set STRIPE_WEBHOOK_SECRET in .env (the API and this script share it)');
  }

  await stripeWebhook(
    'account.updated',
    {
      id: account.stripeAccountId,
      object: 'account',
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      country: 'US',
      requirements: { currently_due: [] },
    },
    account.stripeAccountId as string,
    secret,
  );
  await until(async () => (await call('GET', '/v1/payments/account')).chargesEnabled === true);
  step('Stripe verified the account (webhook)', 'clients can now pay online');

  const deposit = await call('POST', `/v1/projects/${projectId}/invoices/from-proposal`, {
    proposalId,
    kind: 'deposit',
  });
  const sent = await call('POST', `/v1/invoices/${deposit.id}/send`, { channel: 'email' });

  step(
    `Invoiced the deposit: invoice ${sent.invoice.number}, ${money(deposit.totalCents)}`,
    `emailed to ${sent.message.recipient}: ${sent.link.url}`,
  );

  const token = String(sent.link.url).split('/').pop()!;
  const view = await publicCall('GET', `/v1/public/links/${token}/invoice`);
  const checkout = await publicCall('POST', `/v1/public/links/${token}/invoice/checkout`);

  step(
    'Opened it as the homeowner and pressed Pay',
    `${view.company.name}, ${money(view.balanceCents)} due; Stripe Checkout: ${checkout.url}`,
  );

  await stripeWebhook(
    'checkout.session.completed',
    {
      id: checkout.sessionId,
      object: 'checkout.session',
      mode: 'payment',
      amount_total: view.balanceCents,
      currency: String(view.currency).toLowerCase(),
      payment_status: 'paid',
      payment_intent: `pi_smoke_${Date.now()}`,
      metadata: { companyId, invoiceId: deposit.id },
    },
    account.stripeAccountId as string,
    secret,
  );

  const paid = await until(async () => {
    const invoice = await call('GET', `/v1/invoices/${deposit.id}`);

    return invoice.status === 'paid' ? invoice : undefined;
  });
  const notice = await waitForNotification(deposit.id as string, 'invoiceId');

  step(
    'The card payment came in (webhook): the deposit is paid',
    `${paid.payments.length} payment, ${money(paid.amountPaidCents)}; "${notice.title}"`,
  );

  return true;
}

/**
 * Deliver: supplier orders from the signed option's parts list (sent once the deposit is paid),
 * the install job with its crew, checklist, photos and an as-built change, then the night
 * walkthrough: aiming, a punch item, the client's sign-off, the handover pack, and the final
 * invoice it drafts, paid by check.
 */
async function delivery(
  projectId: string,
  proposalId: string,
  depositPaid: boolean,
): Promise<void> {
  if (!depositPaid) {
    const deposit = await call('POST', `/v1/projects/${projectId}/invoices/from-proposal`, {
      proposalId,
      kind: 'deposit',
    });

    await call('POST', `/v1/invoices/${deposit.id}/issue`);
    await call('POST', `/v1/invoices/${deposit.id}/payments`, {
      amountCents: deposit.totalCents,
      method: 'check',
      reference: 'Check 1041',
    });
    step(
      'Recorded the deposit paid by check',
      `invoice ${deposit.number}, ${money(deposit.totalCents)}`,
    );
  }

  const drafts = await call('POST', `/v1/projects/${projectId}/orders/from-bom`, {});

  step(
    `Drafted ${drafts.orders.length} supplier order(s) from the signed option's parts list`,
    (drafts.orders as Json[])
      .map(
        (order) =>
          `${order.supplier.name}: ${order.lines.length} line(s), ${money(order.subtotalCents)}`,
      )
      .concat((drafts.skipped as Json[]).map((line) => `not ordered: ${line.description}`))
      .join('\n  '),
  );

  for (const order of drafts.orders as Json[]) {
    const method = order.supplier.orderEmail ? 'email' : 'none';
    const sent = await call('POST', `/v1/orders/${order.id}/send`, {
      version: order.version,
      method,
      note: 'Please deliver to the shop before Friday.',
    });
    const confirmed = await call('POST', `/v1/orders/${order.id}/confirm`, {
      version: sent.version,
      supplierReference: `SO-${sent.number}`,
    });
    const received = await call('POST', `/v1/orders/${order.id}/receive`, { all: true });

    step(
      `Sent order ${sent.number} to ${sent.supplier.name}, confirmed, received`,
      `${method === 'email' ? `emailed to ${sent.sentTo} (worker log), PDF in the project's documents` : 'phoned in'}; now ${received.status}`,
    );
  }

  const me = await call('GET', '/v1/me');
  const job = await call('POST', `/v1/projects/${projectId}/install-jobs`, {
    leadId: me.id,
    notes: 'Side gate code 4411',
  });
  const day = new Date(Date.now() + 3 * 24 * 3600 * 1000);

  day.setUTCHours(14, 0, 0, 0);

  const booked = await call('POST', `/v1/install-jobs/${job.id}/days`, {
    startsAt: day.toISOString(),
    endsAt: new Date(day.getTime() + 8 * 3600 * 1000).toISOString(),
  });

  step(
    'Planned the install job and booked the install day',
    `${job.checklist.length}-step checklist, ${booked.days.length} day on the calendar; the client is told`,
  );

  for (const item of job.checklist as Json[]) {
    await call('PATCH', `/v1/install-jobs/${job.id}/checklist/${item.id}`, { done: true });
  }

  const photo = SAMPLE_JPEG;
  const after = await call('POST', `/v1/install-jobs/${job.id}/photos`, {
    phase: 'after',
    caption: 'Front of the house, done',
    contentType: 'image/jpeg',
    byteSize: photo.byteLength,
  });
  const put = await fetch(after.upload.url, {
    method: 'PUT',
    headers: after.upload.headers,
    body: photo,
  });

  if (!put.ok) {
    throw new Error(`Upload to storage failed: ${put.status} ${await put.text()}`);
  }

  await call('POST', `/v1/install-jobs/${job.id}/photos/${after.photo.id}/complete`);
  await call('POST', `/v1/install-jobs/${job.id}/materials`, {
    description: '12/2 direct-burial cable',
    quantity: 140,
    unit: 'ft',
  });

  const plan = await call('GET', `/v1/projects/${projectId}/plan`);
  const moved = (plan.fixtures as Json[])[0]!;
  let current = await call('POST', `/v1/install-jobs/${job.id}/as-built`, {
    kind: 'moved',
    planFixtureId: moved.id,
    x: moved.x + 2,
    y: moved.y,
    note: 'Sprinkler head in the way',
  });

  current = await call('POST', `/v1/install-jobs/${job.id}/complete`, {
    version: current.version,
    notes: 'All runs tested at 11.8-12.4 V',
  });
  step(
    'The crew ticked the checklist, added an after photo, logged cable used and a moved light',
    `install ${current.status}: ${current.asBuilt.length} as-built change written to the plan`,
  );

  const handover = await call('POST', `/v1/projects/${projectId}/handover`, {
    controls: [
      { name: 'Transformer timer', setting: 'Photocell on at dusk, off at 11 PM' },
      { name: 'Back yard zone', setting: 'Off after midnight' },
    ],
  });
  const dusk = new Date(day.getTime() + 24 * 3600 * 1000);

  dusk.setUTCHours(1, 30, 0, 0);
  await call('POST', `/v1/handovers/${handover.id}/walkthrough`, {
    startsAt: dusk.toISOString(),
    endsAt: new Date(dusk.getTime() + 3600 * 1000).toISOString(),
  });

  for (const [index, fixture] of (handover.fixtures as Json[]).entries()) {
    await call('PUT', `/v1/handovers/${handover.id}/aiming/${fixture.planFixtureId}`, {
      aimDeg: (index * 45) % 360,
      beamDeg: 36,
      brightnessPct: 80,
      lamp: 'MR16 LED 4 W',
      colorTempK: 2700,
    });
  }

  await call('POST', `/v1/handovers/${handover.id}/punch-items`, {
    title: 'Trim the boxwood off the walkway light',
  });
  step(
    'Night walkthrough: aimed every light and noted a punch item',
    `${handover.fixtures.length} fixture(s) aimed; directions written to the plan`,
  );

  const signed = await call('POST', `/v1/handovers/${handover.id}/sign`, {
    signerName: 'Pat Johnson',
    agree: true,
    acceptOpenItems: true,
  });

  step(
    'The client signed off on the tablet (1 punch item left as a follow-up)',
    `project is now handed_over; summary SHA-256 ${String(signed.signoff.summarySha256).slice(0, 12)}…`,
  );

  const pack = await until(async () => {
    const document = await call('GET', `/v1/documents/${signed.documentId}`);

    return document.status === 'ready' ? document : undefined;
  });

  step('Made the handover pack', `${pack.pageCount} page(s): ${pack.downloadUrl}`);

  const final = await until(async () => {
    const list = (await call('GET', `/v1/projects/${projectId}/invoices`)) as unknown as Json[];

    return list.find((invoice) => invoice.kind === 'final');
  });

  await call('POST', `/v1/invoices/${final.id}/issue`);
  const settled = await call('POST', `/v1/invoices/${final.id}/payments`, {
    amountCents: final.totalCents,
    method: 'check',
    reference: 'Check 1042',
  });

  step(
    `The sign-off drafted the final invoice (${money(final.totalCents)}); recorded the client's check`,
    `invoice ${settled.number}: ${settled.status}`,
  );
}

/**
 * Keeping the client: the asset register the sign-off made (with warranties), a service plan
 * sold to the client (its invoice drafted, project to in_service), a maintenance visit opened,
 * booked, worked (checklist, work log, a warranty claim) and completed, and its report.
 */
async function clientCare(projectId: string): Promise<void> {
  const assets = await until(async () => {
    const list = (await call('GET', `/v1/projects/${projectId}/assets`)) as unknown as Json[];

    return list.length > 0 ? list : undefined;
  });
  const first = assets[0]!;

  step(
    'The sign-off filled the asset register',
    assets
      .map(
        (asset) =>
          `${asset.name}${asset.label ? ` (${asset.label})` : ''}: workmanship warranty to ${asset.laborWarranty.endsOn ?? 'none'}`,
      )
      .join('\n  '),
  );

  const plans = (await call('GET', '/v1/service-plans')) as unknown as Json[];
  const plan =
    plans[0] ??
    (await call('POST', '/v1/service-plans', {
      name: 'Care Plus',
      visitsPerYear: 2,
      priceCents: 29900,
    }));
  const agreement = await call('POST', `/v1/projects/${projectId}/service-agreements`, {
    planId: plan.id,
  });
  const project = await call('GET', `/v1/projects/${projectId}`);

  step(
    `Sold the client the ${agreement.planName} plan (${money(agreement.priceCents)} a year)`,
    `first visit due ${agreement.nextVisitDueOn}; invoice ${agreement.invoiceId} drafted; project is now ${project.stage}`,
  );

  // The worker opens it a few weeks before it is due; open it now instead.
  const opened = await call('POST', `/v1/service-agreements/${agreement.id}/visits`, {});
  // Two weeks out, clear of the install day.
  const start = new Date(Date.now() + 14 * 24 * 3600 * 1000);

  start.setUTCHours(15, 0, 0, 0);

  const visit = await call('POST', `/v1/service-visits/${opened.id}/schedule`, {
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + 2 * 3600 * 1000).toISOString(),
  });

  step('Opened and booked the maintenance visit', `${visit.title}, ${visit.appointment.startsAt}`);

  for (const item of visit.checklist as Json[]) {
    await call('PATCH', `/v1/service-visits/${visit.id}/checklist/${item.id}`, { done: true });
  }

  await call('POST', `/v1/service-visits/${visit.id}/items`, {
    assetId: first.id,
    action: 'cleaned',
    notes: 'Lens cleaned, plants trimmed back',
  });

  const claim = await call('POST', `/v1/assets/${first.id}/warranty-claims`, {
    cover: 'labor',
    issue: 'Loose connection at the fixture',
    visitId: visit.id,
  });

  step(
    'Worked the visit: checklist ticked, work logged, a warranty claim opened',
    `${visit.checklist.length} step(s); claim ${claim.status}, ${claim.inWarranty ? 'under warranty' : 'out of warranty'}`,
  );

  const current = await call('GET', `/v1/service-visits/${visit.id}`);
  const done = await call('POST', `/v1/service-visits/${visit.id}/complete`, {
    version: current.version,
    summary: 'Cleaned and checked every light; tightened one connection under warranty.',
  });
  const report = await until(async () => {
    const document = await call('GET', `/v1/documents/${done.documentId}`);

    return document.status === 'ready' ? document : undefined;
  });
  const after = await call('GET', `/v1/service-agreements/${agreement.id}`);

  step(
    'Completed the visit and made the report (the client gets a link)',
    `${report.pageCount} page(s): ${report.downloadUrl}; next visit due ${after.nextVisitDueOn}`,
  );
}

/**
 * Smart controls: link the client's controller with its serial and pairing code (the fake
 * maker's cloud), see it come online, name a zone, switch zones from the office, save a sunset
 * schedule, see it reach the controller and preview when the lights come on this week.
 */
async function smartControls(projectId: string): Promise<void> {
  const project = await call('GET', `/v1/projects/${projectId}`);
  const propertyUrl = `/v1/customers/${project.client.customerId}/properties/${project.propertyId}`;
  const property = await call('GET', propertyUrl);

  // Sunset schedules need the property on the map (the app sets it from the address).
  if (property.latitude === null) {
    await call('PATCH', propertyUrl, {
      version: property.version,
      latitude: 30.2672,
      longitude: -97.7431,
    });
  }

  const serialNumber = `FAKE-4CH-${randomUUID().slice(0, 6).toUpperCase()}`;
  const linked = await call('POST', `/v1/properties/${project.propertyId}/controllers`, {
    provider: 'fake',
    serialNumber,
    pairingCode: '482913',
    projectId,
    location: 'Garage wall',
  });
  const online = await until(async () => {
    const controller = await call('GET', `/v1/controllers/${linked.id}`);

    return controller.connection === 'online' ? controller : undefined;
  });

  step(
    `Linked the client's controller ${serialNumber}`,
    `${online.zones.length} zones, ${online.connection}; in the asset register as ${online.assetId}`,
  );

  const [front, , steps] = online.zones as Json[];

  await call('PATCH', `/v1/controllers/${linked.id}/zones/${front!.id}`, {
    version: front!.version,
    name: 'Front walk',
  });

  const sent = await call('POST', `/v1/controllers/${linked.id}/commands`, {
    kind: 'set_zones',
    zones: [
      { zoneId: front!.id, on: true, level: 70 },
      { zoneId: steps!.id, on: true },
    ],
  });
  const done = await until(async () => {
    const commands = (await call(
      'GET',
      `/v1/controllers/${linked.id}/commands`,
    )) as unknown as Json[];
    const command = commands.find((c) => c.id === sent.id);

    return command && command.status !== 'queued' ? command : undefined;
  });
  const lit = await call('GET', `/v1/controllers/${linked.id}`);

  step(
    `Switched zones from the office: ${done.status}`,
    (lit.zones as Json[])
      .map((zone) => `${zone.name} ${zone.on ? `on ${zone.level}%` : 'off'}`)
      .join(', '),
  );

  await call('POST', `/v1/controllers/${linked.id}/schedules`, {
    name: 'Dusk to 11',
    on: { trigger: 'sunset', offsetMinutes: 15 },
    off: { trigger: 'time', time: '23:00' },
    level: 80,
  });

  const synced = await until(async () => {
    const controller = await call('GET', `/v1/controllers/${linked.id}`);

    return controller.scheduleSync === 'synced' ? controller : undefined;
  });
  const runs = (await call(
    'GET',
    `/v1/controllers/${linked.id}/schedule-preview?days=3`,
  )) as unknown as Json[];

  step(
    `Saved a sunset schedule; the controller has it (${synced.scheduleSync})`,
    runs
      .map((run) =>
        run.onAt
          ? `${run.date}: on ${run.onAt}, off ${run.offAt}`
          : `${run.date}: ${run.note as string}`,
      )
      .join('\n  '),
  );
}

/**
 * CompanyCam: connect the (fake) account, find the client's project there, link it, and wait for
 * its photos to arrive as site photos.
 */
async function companyCam(projectId: string): Promise<void> {
  const { authorizeUrl } = await call('POST', '/v1/integrations/companycam/connect');
  const returned = new URL(authorizeUrl).searchParams;

  if (!returned.has('code')) {
    step('Skipped CompanyCam', 'a person has to approve a real account (COMPANYCAM_PROVIDER=fake)');

    return;
  }

  const account = await call('POST', '/v1/integrations/companycam/complete', {
    code: returned.get('code'),
    state: returned.get('state'),
  });

  step('Connected CompanyCam', `${account.accountName}: ${account.status}`);

  const found = await call('GET', '/v1/integrations/companycam/projects?q=oak%20hill');
  const source = (found.items as Json[])[0]!;

  await call('PUT', `/v1/projects/${projectId}/companycam`, { companyCamProjectId: source.id });

  const link = await until(async () => {
    const current = await call('GET', `/v1/projects/${projectId}/companycam`);

    return current.syncing ? undefined : current;
  });

  if (link.lastError || link.photosImported === 0) {
    throw new Error(`No photos came in from CompanyCam: ${link.lastError}`);
  }

  step(
    `Linked "${link.name}" and brought its photos in`,
    `${link.photosImported} photo(s), now in the project's media`,
  );
}

/**
 * The marketplace: search every brand, compare what two suppliers charge for the same wire, put
 * offers from both in one cart, and check out into one shop stock order per supplier.
 */
async function marketplace(): Promise<void> {
  const brands = (await call('GET', '/v1/marketplace/brands')) as unknown as Json[];
  const wire = (await call('GET', '/v1/marketplace/items?q=DEMO-WIRE-12')).items[0] as Json;
  const light = (await call('GET', '/v1/marketplace/items?q=SHORE-BOL-1')).items[0] as Json;

  if (!wire || !light) {
    throw new Error('The marketplace demo data is missing. Run: npm run db:seed');
  }

  step(
    `Browsed the marketplace: ${brands.length} brand(s); compared "${wire.accessory.name}"`,
    (wire.offers as Json[])
      .map(
        (offer) =>
          `${offer.supplier.name}: ${money(offer.netUnitPriceCents)}/ft, ${offer.stockStatus}${offer.linked ? ', your supplier' : ''}`,
      )
      .join('\n  '),
  );

  for (const [offer, quantity] of [
    ...(wire.offers as Json[]).slice(0, 2).map((offer) => [offer, 500] as const),
    [light.offers[0] as Json, 2] as const,
  ]) {
    await call('PUT', `/v1/marketplace/cart/items/${offer.id}`, { quantity });
  }

  const cart = await call('GET', '/v1/marketplace/cart');

  step(
    `Filled one cart from ${cart.suppliers.length} suppliers`,
    (cart.suppliers as Json[])
      .map(
        (group) =>
          `${group.supplier.name}: ${group.lines.length} line(s), ${money(group.subtotalCents)}`,
      )
      .join('\n  '),
  );

  const { orders } = await call('POST', '/v1/marketplace/cart/checkout', {
    id: randomUUID(),
    version: cart.version,
    shipTo: 'The shop, 9 Shop Road, Austin, TX',
  });

  for (const order of orders as Json[]) {
    await call('POST', `/v1/orders/${order.id}/send`, { version: order.version });
  }

  step(
    `Checked out into ${orders.length} shop stock order(s) and sent them`,
    (orders as Json[])
      .map((order) => `order ${order.number} to ${order.supplier.name}`)
      .join('\n  '),
  );
}

/** Sends a webhook the way Stripe signs it (t=<time>,v1=<HMAC-SHA256 of "time.body">). */
async function stripeWebhook(
  type: string,
  object: Json,
  account: string,
  secret: string,
): Promise<void> {
  const body = JSON.stringify({
    id: `evt_smoke_${randomUUID()}`,
    object: 'event',
    type,
    account,
    livemode: false,
    created: Math.floor(Date.now() / 1000),
    data: { object },
  });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');
  const res = await fetch(`${API}/v1/webhooks/stripe`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Stripe-Signature': `t=${time},v1=${signature}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Stripe webhook ${type} -> ${res.status}\n${await res.text()}`);
  }
}

async function until<T>(probe: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 30; i++) {
    const value = await probe();

    if (value) {
      return value;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error('Nothing changed within 30 s. Is the worker running?');
}

/**
 * Leads and booking: a website form sends a lead, the owner is told, a night demo is booked (the
 * homeowner gets a text), a second booking at the same time is refused, the demo moves, the lead
 * becomes a client and project, and the team calendar feed shows it.
 */
async function leadsAndBooking(): Promise<void> {
  const source = await call('POST', '/v1/lead-sources', {
    name: 'Website form',
    kind: 'website_form',
    publicForm: true,
  });

  step('Added a lead source with a website form', `open it in a browser: ${source.formUrl}`);

  const formPath = new URL(source.formUrl as string).pathname;

  await call('PATCH', `/v1/lead-sources/${source.id}`, {
    version: source.version,
    form: { heading: 'Light up your yard', accentColor: '#F6B73C' },
  });

  const page = await fetch(`${API}${formPath}`);
  const embed = await fetch(`${API}${formPath}/embed.js`);

  if (!page.ok || !(await page.text()).includes('Light up your yard') || !embed.ok) {
    throw new Error(`The website form did not load (page ${page.status}, embed ${embed.status})`);
  }

  step('Changed its heading and opened the ready-made form', `to embed: ${source.embedCode}`);

  await publicCall('POST', formPath, {
    name: 'Morgan Diaz',
    email: 'morgan@example.com',
    phone: '(512) 555-0199',
    addressLine1: '88 Cedar Ct',
    city: 'Austin',
    region: 'TX',
    message: 'Path lights and uplights on two oaks',
    pageUrl: 'https://demo-lighting.example/quote?utm_source=google',
  });

  const leads = await call('GET', `/v1/leads?sourceId=${source.id}`);
  const lead = (leads.items as Json[])[0]!;

  step(
    'A homeowner sent the website form',
    `${lead.name}, ${lead.formattedAddress}: "${lead.message}" (from ${lead.pageUrl})`,
  );

  for (let i = 0; i < 30; i++) {
    const page = await call('GET', '/v1/notifications');
    const found = (page.items as Json[]).find(
      (n) => n.type === 'lead.created' && n.data.leadId === lead.id,
    );

    if (found) {
      step('The owner was told', `"${found.title}": ${found.body}`);
      break;
    }

    if (i === 29) {
      throw new Error('No "new lead" notification within 30 s. Is the worker running?');
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  // Tomorrow evening, an hour after dark in Texas (01:00 UTC).
  const start = new Date(Date.now() + 2 * 24 * 3600 * 1000);

  start.setUTCHours(1, 0, 0, 0);

  const hour = 3600 * 1000;
  const demo = await call('POST', '/v1/appointments', {
    type: 'night_demo',
    leadId: lead.id,
    startsAt: start.toISOString(),
    endsAt: new Date(start.getTime() + hour).toISOString(),
  });
  const booked = await call('GET', `/v1/leads/${lead.id}`);

  step(
    'Booked a night demo for the lead',
    `"${demo.title}" at ${demo.where}, ${demo.startsAt}; lead is now ${booked.status}; the homeowner gets a text (worker log) and a reminder a day before`,
  );

  const clash = await fetch(`${API}/v1/appointments`, {
    method: 'POST',
    headers: { ...auth, 'X-Company-Id': companyId, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'consultation',
      title: 'Double booking',
      startsAt: new Date(start.getTime() + hour / 2).toISOString(),
      endsAt: new Date(start.getTime() + 2 * hour).toISOString(),
    }),
  });
  const refused = (await clash.json()) as Json;

  if (clash.status !== 409 || refused.code !== 'schedule_conflict') {
    throw new Error(`Expected a schedule conflict, got ${clash.status}`);
  }

  step('A second booking at the same time was refused', `409 ${refused.code}: ${refused.detail}`);

  const moved = await call('PATCH', `/v1/appointments/${demo.id}`, {
    version: demo.version,
    startsAt: new Date(start.getTime() + hour).toISOString(),
    endsAt: new Date(start.getTime() + 2 * hour).toISOString(),
  });

  step(
    'Moved the demo an hour later',
    `new reminder due ${moved.reminderDueAt}; the homeowner is told`,
  );

  const converted = await call('POST', `/v1/leads/${lead.id}/convert`, { version: booked.version });

  step(
    'Converted the lead into a client, a property and a project',
    `customer ${converted.customerId}, project ${converted.projectId}`,
  );

  for (let i = 0; i < 30; i++) {
    const appointment = await call('GET', `/v1/appointments/${demo.id}`);

    if (appointment.projectId === converted.projectId) {
      step('The demo moved onto the new project', `project ${appointment.projectId}`);
      break;
    }

    if (i === 29) {
      throw new Error('The demo did not move to the project within 30 s. Is the worker running?');
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  const feed = await call('POST', '/v1/calendar-feed');
  const ics = await fetch(feed.url as string);
  const text = await ics.text();

  if (!ics.ok || !text.startsWith('BEGIN:VCALENDAR')) {
    throw new Error(`Calendar feed failed: ${ics.status}\n${text}`);
  }

  step(
    'Read the team calendar feed (paste the address into Google, Outlook or Apple Calendar)',
    `${text.match(/BEGIN:VEVENT/g)?.length ?? 0} event(s) at ${feed.url}`,
  );

  const pipeline = await call('GET', '/v1/leads/pipeline');

  step(
    'Lead pipeline',
    Object.entries(pipeline.counts as Json)
      .map(([status, count]) => `${status} ${count}`)
      .join(', '),
  );
}

/**
 * What the app stores ask for: reporting something the AI made, and deleting an account in the
 * app. The account is a second person's, so the company above stays for you to look at.
 */
async function storeRules(projectId: string, renderId: string): Promise<void> {
  const report = await call('POST', `/v1/projects/${projectId}/renders/${renderId}/reports`, {
    reason: 'inaccurate',
    details: 'The oak tree is missing',
  });

  step('Reported the render to Nechtr support', `report ${report.id}, ${report.status}`);

  const leaver = `smoke-leaver-${randomUUID().slice(0, 8)}`;
  const as = { Authorization: `Bearer dev:${leaver}:${leaver}@example.com` };

  // The other person is not in the company used so far. This is the last step, so it stays unset.
  companyId = '';

  const company = await call('POST', '/v1/companies', { name: 'Leaving Lighting' }, as);
  const preview = await call('GET', '/v1/me/deletion', undefined, as);

  step(
    'Asked what deleting an account would do',
    [...preview.deleted, ...preview.kept].join('\n  '),
  );

  const { closedCompanies } = await call(
    'POST',
    '/v1/me/deletion',
    { confirm: 'DELETE', companies: [{ companyId: company.id, action: 'close' }] },
    as,
  );
  const after = await fetch(`${API}/v1/me`, { headers: as });
  const { code } = (await after.json()) as Json;

  if (after.status !== 401 || code !== 'account_deleted') {
    throw new Error(`The deleted account can still sign in: ${after.status} ${code}`);
  }

  step(
    'Deleted a second account and closed its company (the worker log shows the email)',
    `${closedCompanies[0].companyName} is erased after ${closedCompanies[0].eraseAfter}`,
  );
}

/** A call as the homeowner: no sign-in, no company header. */
async function publicCall(method: string, path: string, body?: unknown): Promise<Json> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();

  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}\n${text}`);
  }

  return JSON.parse(text) as Json;
}

/** Invites an installer, and joins as them through the link in the email. */
async function inviteTeammate(): Promise<void> {
  const crewUid = `${uid}-crew`;
  const email = `${crewUid}@example.com`;
  // Someone who isn't a member yet sends no X-Company-Id.
  const crew = { Authorization: `Bearer dev:${crewUid}:${email}`, 'X-Company-Id': '' };
  const invite = await call('POST', '/v1/companies/current/invites', { email, role: 'installer' });
  const token = (invite.acceptUrl as string).split('/').at(-1);
  const preview = await call('GET', `/v1/public/invitations/${token}`, undefined, crew);

  step('Invited an installer by email', `${email} to ${preview.companyName}`);

  await call('POST', '/v1/me/invitations/accept', { token }, crew);

  const members = (await call('GET', '/v1/companies/current/members')) as unknown as Json[];
  const joined = members.find((member) => member.email === email)!;
  const notice = await waitForNotification(joined.userId, 'userId');
  const { seats } = await call('GET', '/v1/billing/subscription');

  step('They joined', `"${notice.title}". Seats: ${seats.used} of ${seats.limit}`);
}

function lines(bom: Json): string {
  return (bom.lines as Json[])
    .map((line) => {
      const name = line.fixture?.name ?? line.accessory?.name ?? line.description;

      return `${line.quantity} ${line.unit === 'ft' ? 'ft' : '×'} ${name} [${line.source}]`;
    })
    .join('\n  ');
}

function money(cents: number): string {
  return (cents / 100).toFixed(2);
}

async function waitForNotification(id: string, key = 'renderId'): Promise<Json> {
  for (let i = 0; i < 30; i++) {
    const page = await call('GET', '/v1/notifications');
    const found = (page.items as Json[]).find((n) => n.data[key] === id);

    if (found) {
      return found;
    }

    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  throw new Error('No notification within 30 s. Is the worker running?');
}

main().catch((error: unknown) => {
  console.error(`\n✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
