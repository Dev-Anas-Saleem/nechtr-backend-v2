/**
 * Walks the whole render flow against a running API and worker, the way the app will:
 * sign in, create a company and project, upload a photo, place fixtures, request a render,
 * wait for it, and read the notification. Prints each step.
 *
 *   npm run smoke                       # uses a generated test image
 *   npm run smoke -- path/to/yard.jpg   # uses your own JPEG
 *
 * Needs AUTH_MODE=dev on the API (the default in .env.example) and a seeded catalog
 * (npm run db:seed). API_URL defaults to http://localhost:3000.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const API = process.env.API_URL ?? 'http://localhost:3000';
const uid = `smoke-${randomUUID().slice(0, 8)}`;
const auth = { Authorization: `Bearer dev:${uid}:${uid}@example.com` };
let companyId = '';

// Responses are read loosely here; the API's types live in the OpenAPI document.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

async function call(method: string, path: string, body?: unknown, extra: Json = {}): Promise<Json> {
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
  const json = (text ? JSON.parse(text) : {}) as Json;

  if (!res.ok) {
    throw new Error(`${method} ${path} -> ${res.status}\n${JSON.stringify(json, null, 2)}`);
  }

  return json;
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

  const project = await call('POST', '/v1/projects', {
    name: 'Johnson residence',
    clientName: 'Pat Johnson',
    address: '12 Oak Lane',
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
  console.log('\nAll steps passed.');
}

async function waitForNotification(renderId: string): Promise<Json> {
  for (let i = 0; i < 30; i++) {
    const page = await call('GET', '/v1/notifications');
    const found = (page.items as Json[]).find((n) => n.data.renderId === renderId);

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
