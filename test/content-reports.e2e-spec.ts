import { and, eq } from 'drizzle-orm';

import { auditEvents, designVideos, mediaAssets, renders } from '../src/database/schema/index.js';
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
  setPlatformRole,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';

describe('reporting AI renders and videos', () => {
  let t: TestApp;
  let owner: TestUser;
  let installer: TestUser;
  let support: TestUser;
  let headers: Record<string, string>;
  let installerHeaders: Record<string, string>;
  let companyId: string;
  let fixtureId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    owner = newUser();
    installer = newUser();
    support = newUser();
    companyId = await createCompany(t, owner, 'Report Lighting');
    await allowAi(t, owner);
    await addMember(t, companyId, installer, 'installer');
    await setPlatformRole(t, support, 'support');
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    installerHeaders = { ...installer.auth, 'X-Company-Id': companyId };
    fixtureId = await createCatalogFixture(t);
  });
  afterAll(() => t.close());

  beforeEach(() => {
    t.replicate.reset([succeeded()]);
    t.heygen.reset([completed()]);
  });

  async function until(path: string, status: string): Promise<void> {
    await waitFor(
      async () => {
        const res = await t.http.get(path).set(headers);

        return res.body.status === status ? true : undefined;
      },
      { timeoutMs: 25_000 },
    );
  }

  async function queuedRender(): Promise<{ projectId: string; renderId: string; path: string }> {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);

    await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/placements`)
      .set(headers)
      .send({ fixtureId, x: 0.3, y: 0.7, aimDeg: 0 })
      .expect(201);

    const res = await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/renders`)
      .set(headers)
      .expect(202);
    const renderId = res.body.render.id as string;

    return { projectId, renderId, path: `/v1/projects/${projectId}/renders/${renderId}` };
  }

  async function finishedRender() {
    const render = await queuedRender();

    await until(render.path, 'succeeded');

    return render;
  }

  async function finishedVideo(projectId: string, renderId: string) {
    const res = await t.http
      .post(`/v1/projects/${projectId}/videos`)
      .set(headers)
      .send({ renderId, kind: 'motion' })
      .expect(202);
    const videoId = res.body.video.id as string;
    const path = `/v1/projects/${projectId}/videos/${videoId}`;

    await until(path, 'succeeded');

    return { videoId, path };
  }

  const report = (path: string, body: object, as = headers) =>
    t.http.post(`${path}/reports`).set(as).send(body);
  const resolve = (id: string, body: object) =>
    t.http.post(`/v1/admin/content-reports/${id}/resolve`).set(support.auth).send(body);

  const outcomeNotice = (as: Record<string, string>, reportId: string) =>
    waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(as).expect(200);

      return (
        res.body.items as { type: string; body: string; data: Record<string, string> }[]
      ).find((item) => item.type === 'content_report.resolved' && item.data.reportId === reportId);
    });

  it('takes a report from anyone on the project, once per person, and emails support', async () => {
    const { projectId, renderId, path } = await finishedRender();
    const first = await report(
      path,
      { reason: 'sexual', details: '  Private words  ' },
      installerHeaders,
    ).expect(201);

    expect(first.body).toMatchObject({
      targetType: 'render',
      targetId: renderId,
      projectId,
      reason: 'sexual',
      details: 'Private words',
      status: 'open',
      outcome: null,
    });

    const again = await report(path, { reason: 'other' }, installerHeaders).expect(201);

    expect(again.body.id).toBe(first.body.id);

    const alert = await waitFor(async () =>
      t.email.sent.find((mail) => mail.text.includes(first.body.id as string)),
    );

    expect(alert).toMatchObject({
      to: 'support@nechtr.test',
      subject: 'AI render reported: sexual',
    });
    expect(alert.text).not.toContain('Private words');
  });

  it('refuses bad reasons, unfinished content, other companies and people without access', async () => {
    const { path } = await finishedRender();

    await report(path, { reason: 'ugly' }).expect(422);
    await report(path, {}).expect(422);

    const stranger = newUser();
    const theirs = await createCompany(t, stranger);

    await report(path, { reason: 'other' }, { ...stranger.auth, 'X-Company-Id': theirs }).expect(
      404,
    );
    await t.http.get('/v1/admin/content-reports').set(owner.auth).expect(403);

    t.replicate.reset([{ ...succeeded(), status: 'processing', output: null } as never]);
    const queued = await queuedRender();
    const early = await report(queued.path, { reason: 'other' }).expect(409);

    expect(early.body.code).toBe('render_not_ready');
  });

  it('lets staff see the picture and what was asked for, audited in the company', async () => {
    const { path } = await finishedRender();
    const { body: made } = await report(path, { reason: 'inaccurate' }).expect(201);
    const list = await t.http
      .get('/v1/admin/content-reports?reason=inaccurate')
      .set(support.auth)
      .expect(200);

    expect(list.body.items).toContainEqual(
      expect.objectContaining({ id: made.id, companyId, companyName: 'Report Lighting' }),
    );

    const detail = await t.http
      .get(`/v1/admin/content-reports/${made.id}`)
      .set(support.auth)
      .expect(200);

    expect(detail.body.contentUrl).toContain('signature=get');
    expect(detail.body.contentType).toMatch(/^image\//);
    expect(detail.body.askedFor.length).toBeGreaterThan(20);

    const seen = await t.db.system((tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, made.id as string),
            eq(auditEvents.action, 'admin.content_report_viewed'),
          ),
        ),
    );

    expect(seen).toHaveLength(1);
    expect(seen[0]!.companyId).toBe(companyId);
  });

  it('takes a render down with its videos, settles every report of it and tells the reporters', async () => {
    const { projectId, renderId, path } = await finishedRender();
    const video = await finishedVideo(projectId, renderId);
    const [row] = await t.db.system((tx) =>
      tx
        .select({ mediaId: mediaAssets.id, key: mediaAssets.storageKey })
        .from(renders)
        .innerJoin(mediaAssets, eq(mediaAssets.id, renders.outputMediaId))
        .where(eq(renders.id, renderId)),
    );
    const [clip] = await t.db.system((tx) =>
      tx
        .select({ key: mediaAssets.storageKey })
        .from(designVideos)
        .innerJoin(mediaAssets, eq(mediaAssets.id, designVideos.outputMediaId))
        .where(eq(designVideos.id, video.videoId)),
    );

    expect(t.storage.objects.has(row!.key)).toBe(true);
    expect(t.storage.objects.has(clip!.key)).toBe(true);

    const mine = await report(path, { reason: 'hateful' }).expect(201);
    const theirs = await report(path, { reason: 'violent' }, installerHeaders).expect(201);
    const done = await resolve(mine.body.id as string, {
      outcome: 'removed',
      note: 'Clear case',
    }).expect(200);

    expect(done.body).toMatchObject({
      status: 'resolved',
      outcome: 'removed',
      staffNote: 'Clear case',
      contentUrl: null,
    });

    const render = await t.http.get(path).set(headers).expect(200);

    expect(render.body).toMatchObject({ status: 'removed', output: null });

    const removedVideo = await t.http.get(video.path).set(headers).expect(200);

    expect(removedVideo.body).toMatchObject({ status: 'removed', output: null });
    expect(t.storage.objects.has(row!.key)).toBe(false);
    expect(t.storage.objects.has(clip!.key)).toBe(false);

    const media = await t.http.get(`/v1/projects/${projectId}/media`).set(headers).expect(200);

    expect(JSON.stringify(media.body)).not.toContain(row!.mediaId);

    for (const [as, id] of [
      [headers, mine.body.id],
      [installerHeaders, theirs.body.id],
    ] as [Record<string, string>, string][]) {
      expect((await outcomeNotice(as, id)).body).toContain('was taken down');
    }

    expect(
      (await resolve(theirs.body.id as string, { outcome: 'kept' }).expect(409)).body.code,
    ).toBe('report_already_resolved');
    expect((await report(path, { reason: 'other' }).expect(409)).body.code).toBe('render_removed');

    const reuse = await t.http
      .post(`/v1/projects/${projectId}/videos`)
      .set(headers)
      .send({ renderId, kind: 'motion' })
      .expect(409);

    expect(reuse.body.code).toBe('render_removed');
  });

  it('can keep a video, which can then be reported again, or take down only the video', async () => {
    const { projectId, renderId, path } = await finishedRender();
    const video = await finishedVideo(projectId, renderId);
    const first = await report(video.path, { reason: 'real_person' }).expect(201);

    await resolve(first.body.id as string, { outcome: 'kept' }).expect(200);
    expect((await outcomeNotice(headers, first.body.id as string)).body).toContain('stays up');
    await until(video.path, 'succeeded');

    const second = await report(video.path, { reason: 'real_person' }).expect(201);

    expect(second.body.id).not.toBe(first.body.id);
    await resolve(second.body.id as string, { outcome: 'removed' }).expect(200);
    await until(video.path, 'removed');
    await until(path, 'succeeded');
  });

  it('still lets staff take content down after its project was deleted', async () => {
    const { projectId, path } = await finishedRender();
    const made = await report(path, { reason: 'illegal_or_dangerous' }).expect(201);

    await t.http.delete(`/v1/projects/${projectId}`).set(headers).expect(204);

    const done = await resolve(made.body.id as string, { outcome: 'removed' }).expect(200);

    expect(done.body.contentUrl).toBeNull();
  });
});
