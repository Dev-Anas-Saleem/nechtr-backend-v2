import { APP_ENV } from '../src/config/config.module.js';
import type { Env } from '../src/config/env.js';
import { completed, heygenProcessing } from './fakes/fake-heygen.js';
import { processing, succeeded } from './fakes/fake-replicate.js';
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

interface Video {
  id: string;
  kind: string;
  style: string | null;
  status: string;
  script: string | null;
  durationSeconds: number | null;
  presenter: { id: string; name: string } | null;
  error: { code: string; message: string } | null;
  output: { id: string; kind: string; contentType: string; url: string } | null;
  jobId: string;
}

describe('design videos (Replicate motion clips and HeyGen presenters)', () => {
  let t: TestApp;
  let owner: TestUser;
  let headers: Record<string, string>;
  let companyId: string;
  let fixtureId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    owner = newUser();
    companyId = await createCompany(t, owner);
    await allowAi(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    fixtureId = await createCatalogFixture(t);
  });
  afterAll(() => t.close());

  beforeEach(() => {
    t.replicate.reset([succeeded()]);
    t.heygen.reset([completed()]);
  });

  /** A project with a finished night render of one placed spotlight. */
  async function finishedRender(): Promise<{
    projectId: string;
    renderId: string;
    photoId: string;
  }> {
    const { projectId, sceneId, photoId } = await createSceneWithPhoto(t, headers);

    await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/placements`)
      .set(headers)
      .send({ fixtureId, x: 0.3, y: 0.7, aimDeg: 0, label: 'Oak tree' })
      .expect(201);

    const res = await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/renders`)
      .set(headers)
      .expect(202);
    const renderId = res.body.render.id as string;

    await waitFor(
      async () => {
        const render = await t.http
          .get(`/v1/projects/${projectId}/renders/${renderId}`)
          .set(headers);

        return render.body.status === 'succeeded' ? true : undefined;
      },
      { timeoutMs: 20_000 },
    );
    t.replicate.created.length = 0;

    return { projectId, renderId, photoId };
  }

  async function requestVideo(
    projectId: string,
    body: Record<string, unknown>,
    as: Record<string, string> = headers,
  ): Promise<{ video: Video; job: { id: string } }> {
    const res = await t.http
      .post(`/v1/projects/${projectId}/videos`)
      .set(as)
      .send(body)
      .expect(202);

    return res.body as { video: Video; job: { id: string } };
  }

  async function finished(projectId: string, videoId: string): Promise<Video> {
    return waitFor(
      async () => {
        const res = await t.http.get(`/v1/projects/${projectId}/videos/${videoId}`).set(headers);
        const video = res.body as Video;

        return ['succeeded', 'failed'].includes(video.status) ? video : undefined;
      },
      { timeoutMs: 25_000 },
    );
  }

  async function addPresenter(
    body: Record<string, unknown>,
  ): Promise<{ id: string; version: number }> {
    const res = await t.http.post('/v1/video-presenters').set(headers).send(body).expect(201);

    return res.body as { id: string; version: number };
  }

  describe('motion videos', () => {
    it('turns the lights on: daytime photo to night render, stored as a video, with a notification', async () => {
      const { projectId, renderId } = await finishedRender();
      const { video } = await requestVideo(projectId, { renderId, kind: 'motion' });

      expect(video).toMatchObject({ kind: 'motion', style: 'lights_on', status: 'queued' });

      const done = await finished(projectId, video.id);

      expect(done.status).toBe('succeeded');
      expect(done.output).toMatchObject({ kind: 'video', contentType: 'video/mp4' });
      expect(done.output!.url).toContain('.mp4');

      const [call] = t.replicate.created;

      expect(call!.model).toBe('kwaivgi/kling-v2.1');
      expect(call!.input).toMatchObject({ mode: 'pro', duration: 5 });
      expect(call!.input.start_image).toContain('signature=get');
      expect(call!.input.end_image).toContain('signature=get');
      expect(call!.input.start_image).not.toBe(call!.input.end_image);
      expect(call!.input.prompt).toContain('landscape lights fade on');

      const notification = await waitFor(async () => {
        const page = await t.http.get('/v1/notifications').set(headers);

        return (
          page.body.items as { type: string; title: string; data: { videoId?: string } }[]
        ).find((n) => n.data.videoId === video.id);
      });

      expect(notification).toMatchObject({
        type: 'video.succeeded',
        title: 'Your design video is ready',
      });

      const history = await t.http
        .get(`/v1/audit-events?projectId=${projectId}&targetType=design_video`)
        .set(headers)
        .expect(200);

      expect(history.body.items.map((e: { action: string }) => e.action)).toEqual([
        'video.completed',
        'video.requested',
      ]);
    });

    it('drifts over the night render for 10 seconds without an end frame', async () => {
      const { projectId, renderId } = await finishedRender();
      const { video } = await requestVideo(projectId, {
        renderId,
        kind: 'motion',
        style: 'night_drift',
        durationSeconds: 10,
      });

      expect((await finished(projectId, video.id)).status).toBe('succeeded');

      const [call] = t.replicate.created;

      expect(call!.input).toMatchObject({ mode: 'standard', duration: 10 });
      expect(call!.input.end_image).toBeUndefined();
    });

    it('resumes the same prediction after a failed poll instead of paying twice', async () => {
      const { projectId, renderId } = await finishedRender();

      t.replicate.reset([new Error('socket hang up'), processing(), succeeded()]);
      const { video } = await requestVideo(projectId, { renderId, kind: 'motion' });
      const done = await finished(projectId, video.id);

      expect(done.status).toBe('succeeded');
      expect(t.replicate.created).toHaveLength(1);

      const job = await t.http.get(`/v1/jobs/${done.jobId}`).set(headers).expect(200);

      expect(job.body.attempts).toBe(2);
    });

    it('reports a provider failure and tells the requester', async () => {
      const { projectId, renderId } = await finishedRender();

      t.replicate.reset([{ status: 'failed', output: null, error: 'NSFW check failed' }]);
      const { video } = await requestVideo(projectId, { renderId, kind: 'motion' });

      expect(await finished(projectId, video.id)).toMatchObject({
        status: 'failed',
        error: { code: 'video_failed', message: 'NSFW check failed' },
        output: null,
      });

      const notification = await waitFor(async () => {
        const page = await t.http.get('/v1/notifications').set(headers);

        return (page.body.items as { type: string; data: { videoId?: string } }[]).find(
          (n) => n.data.videoId === video.id,
        );
      });

      expect(notification.type).toBe('video.failed');
    });

    it('needs a finished render and options that fit the kind', async () => {
      const { projectId, renderId } = await finishedRender();

      await t.http
        .post(`/v1/projects/${projectId}/videos`)
        .set(headers)
        .send({ renderId, kind: 'motion', script: 'Hello' })
        .expect(400);

      const { projectId: other, sceneId } = await createSceneWithPhoto(t, headers);

      await t.http
        .post(`/v1/projects/${other}/scenes/${sceneId}/placements`)
        .set(headers)
        .send({ fixtureId, x: 0.5, y: 0.5 })
        .expect(201);
      t.replicate.reset([processing()]);
      const pending = await t.http
        .post(`/v1/projects/${other}/scenes/${sceneId}/renders`)
        .set(headers)
        .expect(202);
      const res = await t.http
        .post(`/v1/projects/${other}/videos`)
        .set(headers)
        .send({ renderId: pending.body.render.id, kind: 'motion' })
        .expect(409);

      expect(res.body.code).toBe('render_not_ready');

      // A render of another project is not found here.
      await t.http
        .post(`/v1/projects/${other}/videos`)
        .set(headers)
        .send({ renderId, kind: 'motion' })
        .expect(404);
      t.replicate.reset([succeeded()]);
    });

    it('stores a placeholder clip with VIDEO_PROVIDER=fake', async () => {
      const env = t.app.get<Env>(APP_ENV);
      const { projectId, renderId } = await finishedRender();

      env.VIDEO_PROVIDER = 'fake';

      try {
        const { video } = await requestVideo(projectId, { renderId, kind: 'motion' });
        const done = await finished(projectId, video.id);

        expect(done.status).toBe('succeeded');
        expect(done.output).toMatchObject({ kind: 'video', contentType: 'video/mp4' });
        expect(t.replicate.created).toHaveLength(0);
      } finally {
        env.VIDEO_PROVIDER = 'replicate';
      }
    });
  });

  describe('presenter videos', () => {
    let presenterId: string;

    beforeAll(async () => {
      const me = await userId(t, owner);
      const created = await addPresenter({
        name: 'Matthew',
        avatarId: 'avatar_matthew_01',
        voiceId: 'voice_warm_01',
        userId: me,
      });

      presenterId = created.id;
    });

    it('previews a script built from the design, then presents it in front of the render', async () => {
      const { projectId, renderId } = await finishedRender();
      const preview = await t.http
        .get(`/v1/projects/${projectId}/videos/script?renderId=${renderId}`)
        .set(headers)
        .expect(200);

      expect(preview.body.presenter).toEqual({ id: presenterId, name: 'Matthew' });
      expect(preview.body.script).toBe(
        "Hi there, I'm Matthew with Glow Co. Behind me is your home after dark, with the lighting design we put together for you. It uses 1 low-voltage fixture: 1 spotlight. We light up the oak tree, so the best parts of your yard come alive at night. Everything glows in a warm white light. Have a look at the proposal, and let me know if you have any questions. We'd love to bring this to life for you.",
      );

      t.heygen.reset([heygenProcessing(), completed()]);
      const { video } = await requestVideo(projectId, { renderId, kind: 'presenter' });

      expect(video).toMatchObject({
        kind: 'presenter',
        style: null,
        presenter: { id: presenterId, name: 'Matthew' },
        script: preview.body.script,
      });

      const done = await finished(projectId, video.id);

      expect(done).toMatchObject({ status: 'succeeded', durationSeconds: 42 });
      expect(done.output).toMatchObject({ kind: 'video', contentType: 'video/mp4' });

      const [call] = t.heygen.created;

      expect(call!.idempotencyKey).toBe(video.id);
      expect(call!.input).toMatchObject({
        avatarId: 'avatar_matthew_01',
        voiceId: 'voice_warm_01',
        script: preview.body.script,
      });
      expect(call!.input.backgroundImageUrl).toContain('signature=get');

      const notification = await waitFor(async () => {
        const page = await t.http.get('/v1/notifications').set(headers);

        return (page.body.items as { title: string; data: { videoId?: string } }[]).find(
          (n) => n.data.videoId === video.id,
        );
      });

      expect(notification.title).toBe('Your presentation video is ready');
    });

    it('uses the words the contractor wrote', async () => {
      const { projectId, renderId } = await finishedRender();
      const { video } = await requestVideo(projectId, {
        renderId,
        kind: 'presenter',
        presenterId,
        script: '  Hi Pat, here is your new front yard.  ',
      });

      await finished(projectId, video.id);
      expect(t.heygen.created[0]!.input.script).toBe('Hi Pat, here is your new front yard.');
    });

    it('resumes the same HeyGen video after a failed poll', async () => {
      const { projectId, renderId } = await finishedRender();

      t.heygen.reset([new Error('ECONNRESET'), completed()]);
      const { video } = await requestVideo(projectId, { renderId, kind: 'presenter' });

      expect((await finished(projectId, video.id)).status).toBe('succeeded');
      expect(t.heygen.created).toHaveLength(1);
    });

    it('reports a HeyGen failure', async () => {
      const { projectId, renderId } = await finishedRender();

      t.heygen.reset([
        {
          ...heygenProcessing(),
          status: 'failed',
          failureCode: 'avatar_not_found',
          failureMessage: 'Avatar not found',
        },
      ]);
      const { video } = await requestVideo(projectId, { renderId, kind: 'presenter' });

      expect(await finished(projectId, video.id)).toMatchObject({
        status: 'failed',
        error: { code: 'video_failed', message: 'Avatar not found' },
      });
    });

    it('fails clearly when HeyGen is not configured', async () => {
      const { projectId, renderId } = await finishedRender();

      t.heygen.configured = false;
      const { video } = await requestVideo(projectId, { renderId, kind: 'presenter' });

      expect((await finished(projectId, video.id)).error?.code).toBe('provider_not_configured');
    });

    it('asks which avatar presents when the requester has none and there are several', async () => {
      const { projectId, renderId } = await finishedRender();
      const sales = newUser();

      await addMember(t, companyId, sales, 'sales');
      await allowAi(t, sales);
      const extra = await addPresenter({ name: 'Office', avatarId: 'avatar_office' });
      const asSales = { ...sales.auth, 'X-Company-Id': companyId };
      const res = await t.http
        .post(`/v1/projects/${projectId}/videos`)
        .set(asSales)
        .send({ renderId, kind: 'presenter' })
        .expect(409);

      expect(res.body.code).toBe('presenter_required');

      const { video } = await requestVideo(
        projectId,
        { renderId, kind: 'presenter', presenterId: extra.id },
        asSales,
      );

      expect(video.presenter?.name).toBe('Office');
      await finished(projectId, video.id);
      await t.http.delete(`/v1/video-presenters/${extra.id}`).set(headers).expect(204);
    });

    it('returns the first video for a repeated Idempotency-Key', async () => {
      const { projectId, renderId } = await finishedRender();
      const send = () =>
        t.http
          .post(`/v1/projects/${projectId}/videos`)
          .set({ ...headers, 'Idempotency-Key': `video-${renderId}` })
          .send({ renderId, kind: 'presenter' })
          .expect(202);
      const first = await send();
      const again = await send();

      expect(again.body.video.id).toBe(first.body.video.id);
      expect(again.body.video.presenter.name).toBe('Matthew');
      await finished(projectId, first.body.video.id);

      const list = await t.http
        .get(`/v1/projects/${projectId}/videos?renderId=${renderId}`)
        .set(headers)
        .expect(200);

      expect(list.body.map((v: Video) => v.id)).toEqual([first.body.video.id]);
    });

    it('stores a placeholder clip with AVATAR_PROVIDER=fake', async () => {
      const env = t.app.get<Env>(APP_ENV);
      const { projectId, renderId } = await finishedRender();

      env.AVATAR_PROVIDER = 'fake';

      try {
        const { video } = await requestVideo(projectId, { renderId, kind: 'presenter' });

        expect((await finished(projectId, video.id)).status).toBe('succeeded');
        expect(t.heygen.created).toHaveLength(0);
      } finally {
        env.AVATAR_PROVIDER = 'heygen';
      }
    });
  });

  describe('AI avatars', () => {
    it('keeps one avatar per member, versions edits and archives', async () => {
      const member = newUser();

      await addMember(t, companyId, member, 'designer');
      const memberId = await userId(t, member);
      const created = await addPresenter({ name: 'Sam', avatarId: 'avatar_sam', userId: memberId });
      const dup = await t.http
        .post('/v1/video-presenters')
        .set(headers)
        .send({ name: 'Sam again', avatarId: 'avatar_sam2', userId: memberId })
        .expect(409);

      expect(dup.body.code).toBe('presenter_exists');

      const updated = await t.http
        .patch(`/v1/video-presenters/${created.id}`)
        .set(headers)
        .send({ name: 'Samantha', version: created.version })
        .expect(200);

      expect(updated.body).toMatchObject({ name: 'Samantha', version: 2 });
      await t.http
        .patch(`/v1/video-presenters/${created.id}`)
        .set(headers)
        .send({ name: 'Stale', version: created.version })
        .expect(409);

      await t.http.delete(`/v1/video-presenters/${created.id}`).set(headers).expect(204);
      const list = await t.http.get('/v1/video-presenters').set(headers).expect(200);

      expect(list.body.map((p: { id: string }) => p.id)).not.toContain(created.id);
      // Archived, so the member can have a new one.
      await addPresenter({ name: 'Sam', avatarId: 'avatar_sam3', userId: memberId });
    });

    it('refuses bad ids and non-members', async () => {
      await t.http
        .post('/v1/video-presenters')
        .set(headers)
        .send({ name: 'X', avatarId: 'has spaces' })
        .expect(422);

      const outsider = newUser();
      const outsiderId = await userId(t, outsider);
      const res = await t.http
        .post('/v1/video-presenters')
        .set(headers)
        .send({ name: 'X', avatarId: 'avatar_x', userId: outsiderId })
        .expect(422);

      expect(res.body.code).toBe('not_a_member');
    });

    it('lets viewers see avatars and videos but not make them', async () => {
      const viewer = newUser();

      await addMember(t, companyId, viewer, 'viewer');
      const asViewer = { ...viewer.auth, 'X-Company-Id': companyId };
      const { projectId, renderId } = await finishedRender();

      await t.http.get('/v1/video-presenters').set(asViewer).expect(200);
      await t.http.get(`/v1/projects/${projectId}/videos`).set(asViewer).expect(200);
      await t.http
        .post('/v1/video-presenters')
        .set(asViewer)
        .send({ name: 'V', avatarId: 'avatar_v' })
        .expect(403);
      await t.http
        .post(`/v1/projects/${projectId}/videos`)
        .set(asViewer)
        .send({ renderId, kind: 'motion' })
        .expect(403);
    });
  });
});
