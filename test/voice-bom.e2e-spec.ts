import { randomUUID } from 'node:crypto';

import {
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
} from './helpers.js';

interface Match {
  fixture: { id: string };
  confidence: string;
  reason: string;
}

interface Capture {
  id: string;
  status: string;
  parser: string | null;
  items: Array<{ index: number; quantity: number; phrase: string; matches: Match[] }>;
}

describe('Voice-to-BOM', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let base: string;
  let bulletId: string;
  let pathId: string;
  // Letters only, so the parser never reads it as a number.
  const run = `zq${randomUUID()
    .replace(/[^a-f]/g, '')
    .slice(0, 6)}`;

  async function capture(transcript: string, key?: string): Promise<Capture> {
    const req = t.http.post(`${base}/voice`).set(headers);

    if (key) {
      req.set('Idempotency-Key', key);
    }

    const res = await req.send({ transcript }).expect(202);

    expect(res.body.job.type).toBe('bom.voice_parse');

    return ready(res.body.capture.id);
  }

  function ready(id: string): Promise<Capture> {
    return waitFor(async () => {
      const res = await t.http.get(`${base}/voice/${id}`).set(headers).expect(200);

      return res.body.status === 'parsing' ? undefined : (res.body as Capture);
    });
  }

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    const owner = newUser();
    const companyId = await createCompany(t, owner);

    headers = { ...owner.auth, 'X-Company-Id': companyId };
    bulletId = await createCatalogFixture(t, { name: `${run} brass bullet`, wattage: 4 });
    pathId = await createCatalogFixture(t, {
      name: `${run} mushroom path light`,
      fixtureType: 'path',
    });

    const { projectId } = await createSceneWithPhoto(t, headers);
    const bom = await t.http
      .post(`/v1/projects/${projectId}/boms`)
      .set(headers)
      .send({ name: 'Voice', fromDesign: false })
      .expect(201);

    base = `/v1/projects/${projectId}/boms/${bom.body.id}`;
  });
  afterAll(() => t.close());

  let first: Capture;

  it('reads a spoken list and matches each item', async () => {
    first = await capture(
      `Okay so twelve ${run} brass bullets, six ${run} mushroom path lights and a ${run} gizmo`,
      `voice-${run}`,
    );

    expect(first).toMatchObject({ status: 'ready', parser: 'rules' });
    expect(first.items.map((i) => [i.quantity, i.phrase])).toEqual([
      [12, `${run} brass bullets`],
      [6, `${run} mushroom path lights`],
      [1, `${run} gizmo`],
    ]);
    expect(first.items[0]!.matches[0]).toMatchObject({
      fixture: { id: bulletId },
      confidence: 'high',
    });
    expect(first.items[1]!.matches[0]!.fixture.id).toBe(pathId);
    // Only the shared run word fits the gizmo: low guesses, nothing to add without asking.
    expect(first.items[2]!.matches.every((m) => m.confidence === 'low')).toBe(true);
  });

  it('returns the same capture for a retried request', async () => {
    const res = await t.http
      .post(`${base}/voice`)
      .set(headers)
      .set('Idempotency-Key', `voice-${run}`)
      .send({ transcript: 'anything' })
      .expect(202);

    expect(res.body.capture.id).toBe(first.id);
  });

  it('adds confirmed items as voice lines and learns from corrections', async () => {
    const res = await t.http
      .post(`${base}/voice/${first.id}/apply`)
      .set(headers)
      .send({
        items: [
          { index: 0, fixtureId: bulletId, quantity: 12 },
          // The crew calls these bullets "mushroom path lights": a correction.
          { index: 1, fixtureId: bulletId, quantity: 6 },
        ],
      })
      .expect(200);

    expect(res.body.learnedNicknames).toEqual([`${run} mushroom path light`]);
    expect(
      res.body.bom.lines.map((l: { quantity: number; source: string; notes: string }) => [
        l.quantity,
        l.source,
        l.notes,
      ]),
    ).toEqual([
      [12, 'voice', `Said: "okay so twelve ${run} brass bullets"`],
      [6, 'voice', `Said: "six ${run} mushroom path lights"`],
    ]);

    const again = await t.http
      .post(`${base}/voice/${first.id}/apply`)
      .set(headers)
      .send({ items: [] })
      .expect(409);

    expect(again.body.code).toBe('voice_already_applied');
  });

  it('uses the learned nickname next time', async () => {
    const next = await capture(`two ${run} mushroom path lights`);

    expect(next.items[0]!.matches[0]).toMatchObject({
      fixture: { id: bulletId },
      reason: 'nickname',
      confidence: 'high',
    });
  });

  it('refuses items it cannot place', async () => {
    const next = await capture(`one ${run} brass bullet`);
    const res = await t.http
      .post(`${base}/voice/${next.id}/apply`)
      .set(headers)
      .send({ items: [{ index: 5, fixtureId: bulletId, quantity: 1 }] })
      .expect(422);

    expect(res.body.code).toBe('voice_item_invalid');

    const list = await t.http.get(`${base}/voice`).set(headers).expect(200);

    expect(list.body.map((c: Capture) => c.status)).toEqual(['ready', 'ready', 'applied']);
  });
});
