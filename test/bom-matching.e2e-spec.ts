import { randomUUID } from 'node:crypto';

import { and, eq } from 'drizzle-orm';

import { auditEvents } from '../src/database/schema/index.js';
import {
  addMember,
  createCompany,
  createTestApp,
  newUser,
  setPlatformRole,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Match {
  fixture: { id: string; model: string };
  score: number;
  confidence: string;
  reason: string;
}

describe('nicknames and matching', () => {
  let t: TestApp;
  let owner: TestUser;
  let viewer: TestUser;
  let companyId: string;
  const fixtureIds: Record<string, string> = {};
  // Words unique to this run, so other suites' catalog rows never match.
  const run = `zq${randomUUID().slice(0, 6).replace(/\d/g, 'x')}`;

  function as(user: TestUser) {
    return { ...user.auth, 'X-Company-Id': companyId };
  }

  beforeAll(async () => {
    t = await createTestApp();
    owner = newUser();
    viewer = newUser();
    companyId = await createCompany(t, owner);
    await addMember(t, companyId, viewer, 'viewer');

    const editor = newUser();

    await setPlatformRole(t, editor, 'catalog_editor');

    const brand = await t.http
      .post('/v1/admin/catalog/brands')
      .set(editor.auth)
      .send({ name: `Match Brand ${run}` })
      .expect(201);

    for (const [key, model, name, fixtureType, wattage, aliases] of [
      ['bullet4', `${run}-SP4`, `${run} brass bullet`, 'spot', 4, [`${run} Bullets`]],
      ['bullet7', `${run}-SP7`, `${run} brass bullet`, 'spot', 7, []],
      ['path', `${run}-PTH`, `${run} mushroom path light`, 'path', 3, []],
    ] as const) {
      const res = await t.http
        .post('/v1/admin/catalog/fixtures')
        .set(editor.auth)
        .send({ brandId: brand.body.id, model, name, fixtureType, wattage, aliases })
        .expect(201);

      fixtureIds[key] = res.body.id;
    }
  });
  afterAll(() => t.close());

  it('stores catalog aliases normalized', async () => {
    const res = await t.http
      .get(`/v1/catalog/fixtures/${fixtureIds.bullet4}`)
      .set(owner.auth)
      .expect(200);

    expect(res.body.aliases).toEqual([`${run} bullet`]);
  });

  it('matches phrases by alias, model number and words', async () => {
    const res = await t.http
      .post('/v1/bom/match')
      .set(as(viewer))
      .send({
        phrases: [`${run} bullets`, `${run} SP7`, `${run} brass bullets 7 watt`, 'zzzz qqqq'],
      })
      .expect(200);
    const tops = (res.body as Array<{ matches: Match[] }>).map((entry) => entry.matches[0]);

    expect(tops[0]).toMatchObject({ reason: 'alias', fixture: { id: fixtureIds.bullet4 } });
    expect(tops[1]).toMatchObject({ reason: 'model', fixture: { id: fixtureIds.bullet7 } });
    expect(tops[2]).toMatchObject({ confidence: 'high', fixture: { id: fixtureIds.bullet7 } });
    expect(tops[3]).toBeUndefined();
  });

  it('learns a nickname and puts it first, scoped to the company', async () => {
    const created = await t.http
      .post('/v1/bom/nicknames')
      .set(as(owner))
      .send({ phrase: `The ${run} Big Ones`, fixtureId: fixtureIds.path })
      .expect(201);

    expect(created.body).toMatchObject({
      phrase: `the ${run} big one`,
      fixture: { id: fixtureIds.path, model: `${run}-PTH` },
    });

    const matched = await t.http
      .post('/v1/bom/match')
      .set(as(owner))
      .send({ phrases: [`the ${run} big ones`] })
      .expect(200);

    expect(matched.body[0].matches[0]).toMatchObject({
      reason: 'nickname',
      score: 1,
      fixture: { id: fixtureIds.path },
    });

    const other = newUser();
    const otherCompany = await createCompany(t, other, 'Other Co');
    const elsewhere = await t.http
      .post('/v1/bom/match')
      .set({ ...other.auth, 'X-Company-Id': otherCompany })
      .send({ phrases: [`the ${run} big ones`] })
      .expect(200);

    expect(elsewhere.body[0].matches.map((m: Match) => m.reason)).not.toContain('nickname');

    const [event] = await t.db.system((tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, created.body.id),
            eq(auditEvents.action, 'nickname.created'),
          ),
        ),
    );

    expect(event).toBeDefined();
  });

  it('refuses a phrase that already names a fixture, and replays the same request', async () => {
    const id = randomUUID();
    const body = { id, phrase: `${run} wall thing`, fixtureId: fixtureIds.bullet4 };

    await t.http.post('/v1/bom/nicknames').set(as(owner)).send(body).expect(201);
    await t.http.post('/v1/bom/nicknames').set(as(owner)).send(body).expect(201);

    const clash = await t.http
      .post('/v1/bom/nicknames')
      .set(as(owner))
      .send({ phrase: `${run} wall things`, fixtureId: fixtureIds.path })
      .expect(409);

    expect(clash.body).toMatchObject({ code: 'nickname_exists' });
    expect(clash.body.current.fixture.id).toBe(fixtureIds.bullet4);
  });

  it('refuses an empty phrase and an unknown fixture', async () => {
    const empty = await t.http
      .post('/v1/bom/nicknames')
      .set(as(owner))
      .send({ phrase: '!!!', fixtureId: fixtureIds.path })
      .expect(422);

    expect(empty.body.code).toBe('phrase_empty');

    const unknown = await t.http
      .post('/v1/bom/nicknames')
      .set(as(owner))
      .send({ phrase: 'ghost', fixtureId: randomUUID() })
      .expect(422);

    expect(unknown.body.code).toBe('fixture_unavailable');
  });

  it('lets viewers read nicknames but not change them', async () => {
    const list = await t.http.get('/v1/bom/nicknames').set(as(viewer)).expect(200);

    expect(list.body.length).toBeGreaterThanOrEqual(2);
    await t.http
      .post('/v1/bom/nicknames')
      .set(as(viewer))
      .send({ phrase: 'nope', fixtureId: fixtureIds.path })
      .expect(403);
  });

  it('forgets a nickname', async () => {
    const list = await t.http.get('/v1/bom/nicknames').set(as(owner)).expect(200);
    const target = (list.body as Array<{ id: string; phrase: string }>).find((n) =>
      n.phrase.includes('wall thing'),
    )!;

    await t.http.delete(`/v1/bom/nicknames/${target.id}`).set(as(owner)).expect(204);
    await t.http.delete(`/v1/bom/nicknames/${target.id}`).set(as(owner)).expect(404);
  });
});
