import { APP_ENV } from '../src/config/config.module.js';
import type { Env } from '../src/config/env.js';
import { processing, succeeded } from './fakes/fake-replicate.js';
import {
  addMember,
  allowAi,
  createCatalogFixture,
  createCompany,
  createSceneWithPhoto,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
} from './helpers.js';

interface Render {
  id: string;
  status: string;
  error: { code: string; message: string } | null;
  output: { id: string; kind: string; url: string } | null;
  fixtureCount: number;
  jobId: string;
}

describe('night renders through Replicate', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let fixtureId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    const owner = newUser();

    companyId = await createCompany(t, owner);
    await allowAi(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    fixtureId = await createCatalogFixture(t, { renderHints: { lightColor: 'warm white' } });
  });
  afterAll(() => t.close());

  /** A scene with a photo and one placed fixture. */
  async function designedScene(): Promise<{ projectId: string; sceneId: string }> {
    const scene = await createSceneWithPhoto(t, headers);

    await t.http
      .post(`/v1/projects/${scene.projectId}/scenes/${scene.sceneId}/placements`)
      .set(headers)
      .send({ fixtureId, x: 0.3, y: 0.7, aimDeg: 0, label: 'Oak tree' })
      .expect(201);

    return scene;
  }

  async function requestRender(projectId: string, sceneId: string, key?: string) {
    const req = t.http.post(`/v1/projects/${projectId}/scenes/${sceneId}/renders`).set(headers);

    if (key) {
      void req.set('Idempotency-Key', key);
    }

    const res = await req.expect(202);

    return res.body as { render: Render; job: { id: string; status: string } };
  }

  async function finished(projectId: string, renderId: string): Promise<Render> {
    return waitFor(
      async () => {
        const res = await t.http.get(`/v1/projects/${projectId}/renders/${renderId}`).set(headers);
        const render = res.body as Render;

        return ['succeeded', 'failed'].includes(render.status) ? render : undefined;
      },
      { timeoutMs: 25_000 },
    );
  }

  it('renders a scene, stores the image and records who asked', async () => {
    t.replicate.reset([processing(), processing(), succeeded()]);
    const { projectId, sceneId } = await designedScene();
    const { render, job } = await requestRender(projectId, sceneId);

    expect(render).toMatchObject({ status: 'queued', fixtureCount: 1, output: null });
    expect(job.status).toBe('queued');

    const done = await finished(projectId, render.id);

    expect(done.status).toBe('succeeded');
    expect(done.output).toMatchObject({ kind: 'render' });
    expect(done.output!.url).toContain(`companies/${companyId}/projects/${projectId}/media/`);

    // The provider got the photo and a prompt built from the design.
    const [call] = t.replicate.created;

    expect(call!.model).toBe('black-forest-labs/flux-kontext-pro');
    expect(call!.input.input_image).toContain('signature=get');
    expect(call!.input.prompt).toContain('lighting the oak tree');

    const history = await t.http
      .get(`/v1/audit-events?projectId=${projectId}&targetType=render`)
      .set(headers)
      .expect(200);

    expect(
      history.body.items.map((e: { action: string; actorType: string }) => [e.action, e.actorType]),
    ).toEqual([
      ['render.completed', 'system'],
      ['render.requested', 'user'],
    ]);

    const list = await t.http
      .get(`/v1/projects/${projectId}/renders?sceneId=${sceneId}`)
      .set(headers)
      .expect(200);

    expect(list.body.map((r: Render) => r.id)).toEqual([render.id]);
  });

  it('resumes the same prediction after a failed attempt instead of paying twice', async () => {
    t.replicate.reset([new Error('socket hang up'), succeeded()]);
    const { projectId, sceneId } = await designedScene();
    const { render } = await requestRender(projectId, sceneId);
    const done = await finished(projectId, render.id);

    expect(done.status).toBe('succeeded');
    expect(t.replicate.created).toHaveLength(1);

    const job = await t.http.get(`/v1/jobs/${done.jobId}`).set(headers).expect(200);

    expect(job.body.attempts).toBe(2);
  });

  it('reports a provider failure without retrying', async () => {
    t.replicate.reset([{ status: 'failed', output: null, error: 'Input image could not be read' }]);
    const { projectId, sceneId } = await designedScene();
    const { render } = await requestRender(projectId, sceneId);
    const done = await finished(projectId, render.id);

    expect(done).toMatchObject({
      status: 'failed',
      error: { code: 'render_failed', message: 'Input image could not be read' },
      output: null,
    });
  });

  it('fails clearly when Replicate is not configured', async () => {
    t.replicate.reset([succeeded()]);
    t.replicate.configured = false;
    const { projectId, sceneId } = await designedScene();
    const { render } = await requestRender(projectId, sceneId);
    const done = await finished(projectId, render.id);

    expect(done.error?.code).toBe('provider_not_configured');
    t.replicate.configured = true;
  });

  it('returns the first render for a repeated Idempotency-Key', async () => {
    t.replicate.reset([succeeded()]);
    const { projectId, sceneId } = await designedScene();
    const first = await requestRender(projectId, sceneId, 'render-key-1');
    const again = await requestRender(projectId, sceneId, 'render-key-1');

    expect(again.render.id).toBe(first.render.id);
    expect(again.job.id).toBe(first.job.id);
    await finished(projectId, first.render.id);
  });

  it('needs a photo and at least one fixture', async () => {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);
    const res = await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/renders`)
      .set(headers)
      .expect(409);

    expect(res.body.code).toBe('scene_has_no_fixtures');
  });

  it('lets sales request renders but not viewers', async () => {
    t.replicate.reset([succeeded()]);
    const { projectId, sceneId } = await designedScene();
    const viewer = newUser();
    const sales = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    await addMember(t, companyId, sales, 'sales');
    await allowAi(t, sales);
    const url = `/v1/projects/${projectId}/scenes/${sceneId}/renders`;

    await t.http
      .post(url)
      .set({ ...viewer.auth, 'X-Company-Id': companyId })
      .expect(403);
    const res = await t.http
      .post(url)
      .set({ ...sales.auth, 'X-Company-Id': companyId })
      .expect(202);

    await finished(projectId, res.body.render.id);
  });

  it('copies the photo as the render with RENDER_PROVIDER=fake', async () => {
    const env = t.app.get<Env>(APP_ENV);
    const created = t.replicate.created.length;

    env.RENDER_PROVIDER = 'fake';

    try {
      const { projectId, sceneId } = await designedScene();
      const { render } = await requestRender(projectId, sceneId);
      const done = await finished(projectId, render.id);

      expect(done.status).toBe('succeeded');
      expect(done.output).toMatchObject({ kind: 'render' });
      expect(t.replicate.created).toHaveLength(created);
    } finally {
      env.RENDER_PROVIDER = 'replicate';
    }
  });
});
