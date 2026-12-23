import { eq } from 'drizzle-orm';

import { APP_ENV } from '../src/config/config.module.js';
import type { Env } from '../src/config/env.js';
import { aiPermissions, auditEvents, type AiFeature } from '../src/database/schema/index.js';
import { AiPermissionsService } from '../src/modules/ai-permissions/ai-permissions.service.js';
import { TranscriptParser } from '../src/modules/bom/transcript-parser.js';
import { completed } from './fakes/fake-heygen.js';
import { succeeded } from './fakes/fake-replicate.js';
import {
  addMember,
  allowAi,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  userId,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

interface Permission {
  feature: AiFeature;
  status: string;
  disclosureVersion: string;
  dataSent: string[];
  recipients: { name: string; privacyUrl: string }[];
  allowedAt: string | null;
}

describe('permission to use outside AI services', () => {
  let t: TestApp;
  let owner: TestUser;
  let companyId: string;
  let fixtureId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    owner = newUser();
    companyId = await createCompany(t, owner);
    fixtureId = await createCatalogFixture(t);
    await allowAi(t, owner);
  });
  afterAll(() => t.close());

  beforeEach(() => {
    t.replicate.reset([succeeded()]);
    t.heygen.reset([completed()]);
  });

  const as = (user: TestUser) => ({ ...user.auth, 'X-Company-Id': companyId });

  async function designer(): Promise<TestUser> {
    const user = newUser();

    await addMember(t, companyId, user, 'designer');

    return user;
  }

  async function permission(user: TestUser, feature: AiFeature): Promise<Permission> {
    const res = await t.http.get('/v1/me/ai-permissions').set(user.auth).expect(200);

    return (res.body as Permission[]).find((item) => item.feature === feature)!;
  }

  const allow = (user: TestUser, feature: AiFeature, disclosureVersion: string) =>
    t.http
      .post(`/v1/me/ai-permissions/${feature}/allow`)
      .set(user.auth)
      .send({ disclosureVersion });
  const withdraw = (user: TestUser, feature: AiFeature) =>
    t.http.post(`/v1/me/ai-permissions/${feature}/withdraw`).set(user.auth);

  async function allowNow(user: TestUser, feature: AiFeature): Promise<void> {
    const { disclosureVersion } = await permission(user, feature);

    await allow(user, feature, disclosureVersion).expect(200);
  }

  async function designedScene(user: TestUser) {
    const scene = await createSceneWithPhoto(t, as(user));

    await t.http
      .post(`/v1/projects/${scene.projectId}/scenes/${scene.sceneId}/placements`)
      .set(as(user))
      .send({ fixtureId, x: 0.3, y: 0.7 })
      .expect(201);

    return scene;
  }

  const requestRender = (user: TestUser, scene: { projectId: string; sceneId: string }) =>
    t.http.post(`/v1/projects/${scene.projectId}/scenes/${scene.sceneId}/renders`).set(as(user));
  const requestVideo = (user: TestUser, projectId: string, body: Record<string, unknown>) =>
    t.http.post(`/v1/projects/${projectId}/videos`).set(as(user)).send(body);

  async function finished(path: string) {
    return waitFor(
      async () => {
        const res = await t.http.get(path).set(as(owner));

        return ['succeeded', 'failed'].includes(res.body.status as string)
          ? (res.body as { status: string; error: { code: string } | null })
          : undefined;
      },
      { timeoutMs: 25_000 },
    );
  }

  async function finishedRender(): Promise<{ projectId: string; renderId: string }> {
    const scene = await designedScene(owner);
    const res = await requestRender(owner, scene).expect(202);
    const renderId = res.body.render.id as string;

    expect((await finished(`/v1/projects/${scene.projectId}/renders/${renderId}`)).status).toBe(
      'succeeded',
    );
    t.replicate.reset([succeeded()]);

    return { projectId: scene.projectId, renderId };
  }

  /** Lets one request past the API's check, as if permission was taken back right after it. */
  async function pastTheRequestCheck<T>(run: () => PromiseLike<T>): Promise<T> {
    const check = vi
      .spyOn(t.app.get(AiPermissionsService), 'requireInTx')
      .mockResolvedValue(undefined);

    try {
      return await run();
    } finally {
      check.mockRestore();
    }
  }

  it('says what is sent, to whom, and that nothing is allowed yet', async () => {
    const res = await t.http.get('/v1/me/ai-permissions').set(newUser().auth).expect(200);
    const list = res.body as Permission[];

    // Voice lists are read by our own rules here, so there is nothing to ask.
    expect(list.map((item) => [item.feature, item.status])).toEqual([
      ['night_render', 'not_asked'],
      ['motion_video', 'not_asked'],
      ['presenter_video', 'not_asked'],
    ]);
    expect(list[0]!.recipients.map(({ name }) => name)).toEqual(['Replicate', 'Black Forest Labs']);
    expect(list[0]!.dataSent.join(' ')).toContain('photo');
  });

  it('refuses a render until it is allowed, and sends nothing', async () => {
    const user = await designer();
    const scene = await designedScene(user);
    const refused = await requestRender(user, scene).expect(403);

    expect(refused.body).toMatchObject({
      code: 'ai_permission_required',
      permission: { feature: 'night_render', status: 'not_asked' },
    });
    expect(t.replicate.created).toHaveLength(0);

    // The error is enough to ask on the spot and try again.
    await allow(user, 'night_render', refused.body.permission.disclosureVersion).expect(200);

    const res = await requestRender(user, scene).expect(202);
    const done = await finished(`/v1/projects/${scene.projectId}/renders/${res.body.render.id}`);

    expect(done.status).toBe('succeeded');
    expect(t.replicate.created).toHaveLength(1);
  });

  it('keeps one feature apart from another', async () => {
    const user = await designer();
    const { projectId, renderId } = await finishedRender();

    await allowNow(user, 'night_render');
    const motion = await requestVideo(user, projectId, { renderId, kind: 'motion' }).expect(403);

    expect(motion.body.permission.feature).toBe('motion_video');
    expect(motion.body.permission.recipients).toContainEqual(
      expect.objectContaining({ name: 'Kling AI (Kuaishou)' }),
    );
  });

  it('records each yes and no once, and audits them', async () => {
    const user = newUser();
    const id = await userId(t, user);
    const { disclosureVersion } = await permission(user, 'night_render');

    await Promise.all([
      allow(user, 'night_render', disclosureVersion).expect(200),
      allow(user, 'night_render', disclosureVersion).expect(200),
    ]);
    await withdraw(user, 'night_render').expect(200, /"status":"withdrawn"/);
    await withdraw(user, 'night_render').expect(200);
    await allow(user, 'night_render', disclosureVersion).expect(200, /"status":"allowed"/);

    const { rows, audit } = await t.db.system(async (tx) => ({
      rows: await tx.select().from(aiPermissions).where(eq(aiPermissions.userId, id)),
      audit: await tx.select().from(auditEvents).where(eq(auditEvents.targetId, id)),
    }));

    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.withdrawnAt === null)).toHaveLength(1);
    expect(audit.map((event) => event.action).sort()).toEqual([
      'ai_permission.allowed',
      'ai_permission.allowed',
      'ai_permission.withdrawn',
    ]);
  });

  it('asks again when another company would get the data', async () => {
    const env = t.app.get<Env>(APP_ENV);
    const model = env.REPLICATE_RENDER_MODEL;
    const user = await designer();
    const scene = await designedScene(user);

    await allowNow(user, 'night_render');
    const old = await permission(user, 'night_render');

    env.REPLICATE_RENDER_MODEL = 'someone-else/night-model';

    try {
      expect((await permission(user, 'night_render')).status).toBe('changed');
      await requestRender(user, scene).expect(403, /ai_permission_required/);

      const stale = await allow(user, 'night_render', old.disclosureVersion).expect(409);

      expect(stale.body.code).toBe('ai_disclosure_changed');
      await allow(user, 'night_render', stale.body.permission.disclosureVersion).expect(200);
    } finally {
      env.REPLICATE_RENDER_MODEL = model;
    }
  });

  it('sends nothing for work still waiting when permission is taken back', async () => {
    const user = await designer();
    const scene = await designedScene(user);
    const { projectId, renderId } = await finishedRender();
    const presenter = await t.http
      .post('/v1/video-presenters')
      .set(as(owner))
      .send({ name: 'Office', avatarId: 'avatar_office' })
      .expect(201);

    for (const feature of ['night_render', 'motion_video', 'presenter_video'] as const) {
      await allowNow(user, feature);
      await withdraw(user, feature).expect(200);
    }

    const paths = await pastTheRequestCheck(async () => {
      const render = await requestRender(user, scene).expect(202);
      const motion = await requestVideo(user, projectId, { renderId, kind: 'motion' }).expect(202);
      const talk = await requestVideo(user, projectId, {
        renderId,
        kind: 'presenter',
        presenterId: presenter.body.id,
      }).expect(202);

      return [
        `/v1/projects/${scene.projectId}/renders/${render.body.render.id}`,
        `/v1/projects/${projectId}/videos/${motion.body.video.id}`,
        `/v1/projects/${projectId}/videos/${talk.body.video.id}`,
      ];
    });

    for (const path of paths) {
      expect(await finished(path)).toMatchObject({
        status: 'failed',
        error: { code: 'ai_permission_withdrawn' },
      });
    }

    expect(t.replicate.created).toHaveLength(0);
    expect(t.heygen.created).toHaveLength(0);
  });

  it("uses a team member's avatar only while that member allows it", async () => {
    const member = await designer();
    const { projectId, renderId } = await finishedRender();
    const presenter = await t.http
      .post('/v1/video-presenters')
      .set(as(owner))
      .send({ name: 'Sam', avatarId: 'avatar_sam', userId: await userId(t, member) })
      .expect(201);
    const body = { renderId, kind: 'presenter', presenterId: presenter.body.id as string };
    const refused = await requestVideo(owner, projectId, body).expect(409);

    expect(refused.body.code).toBe('presenter_permission_required');

    await allowNow(member, 'presenter_video');
    const res = await requestVideo(owner, projectId, body).expect(202);

    expect((await finished(`/v1/projects/${projectId}/videos/${res.body.video.id}`)).status).toBe(
      'succeeded',
    );
  });

  it('reads a voice list with our own rules until the speaker allows the AI service', async () => {
    const env = t.app.get<Env>(APP_ENV);
    const parser = t.app.get<{ external: boolean; parse: TranscriptParser['parse'] }>(
      TranscriptParser,
    );
    const { projectId } = await createSceneWithPhoto(t, as(owner));
    const bom = await t.http
      .post(`/v1/projects/${projectId}/boms`)
      .set(as(owner))
      .send({ name: 'Voice', fromDesign: false })
      .expect(201);
    const base = `/v1/projects/${projectId}/boms/${bom.body.id}/voice`;
    const speak = async (): Promise<string> => {
      const res = await t.http
        .post(base)
        .set(as(owner))
        .send({ transcript: 'two path lights' })
        .expect(202);

      return waitFor(async () => {
        const capture = await t.http.get(`${base}/${res.body.capture.id}`).set(as(owner));

        return capture.body.status === 'ready' ? (capture.body.parser as string) : undefined;
      });
    };

    const outside = vi.spyOn(parser, 'parse').mockResolvedValue({ items: [], parser: 'anthropic' });

    env.VOICE_PARSER = 'anthropic';
    parser.external = true;

    try {
      expect(await speak()).toBe('rules');
      expect(outside).not.toHaveBeenCalled();

      await allowNow(owner, 'voice_list');
      expect(await speak()).toBe('anthropic');
      expect(outside).toHaveBeenCalledOnce();
    } finally {
      outside.mockRestore();
      env.VOICE_PARSER = 'rules';
      parser.external = false;
    }
  });

  it('refuses unknown features and ones that send nothing out', async () => {
    const user = newUser();

    await allow(user, 'mind_reading' as AiFeature, 'x').expect(400);
    await allow(user, 'voice_list', 'x').expect(404, /ai_feature_not_found/);
    await allow(user, 'night_render', 'x').expect(409, /ai_disclosure_changed/);
    await t.http.get('/v1/me/ai-permissions').expect(401);
  });
});
