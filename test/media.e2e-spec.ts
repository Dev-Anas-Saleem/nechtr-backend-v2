import { addMember, createCompany, createTestApp, newUser, type TestApp } from './helpers.js';

describe('media uploads and scene photos', () => {
  let t: TestApp;
  let headers: Record<string, string>;
  let companyId: string;
  let projectId: string;

  beforeAll(async () => {
    t = await createTestApp();
    const owner = newUser();

    companyId = await createCompany(t, owner);
    headers = { ...owner.auth, 'X-Company-Id': companyId };
    const project = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Johnson residence' })
      .expect(201);

    projectId = project.body.id;
  });
  afterAll(() => t.close());

  const photo = { contentType: 'image/jpeg', byteSize: 2_000_000, filename: 'front.jpg' };

  async function startUpload(body: Record<string, unknown> = photo) {
    const res = await t.http
      .post(`/v1/projects/${projectId}/media/uploads`)
      .set(headers)
      .send(body)
      .expect(201);

    return res.body as {
      media: { id: string; status: string };
      upload: { method: string; url: string; headers: Record<string, string> };
    };
  }

  function keyOf(url: string): string {
    return new URL(url).pathname.slice(1);
  }

  async function uploadedPhoto(): Promise<string> {
    const { media, upload } = await startUpload();

    t.storage.simulateUpload(keyOf(upload.url), 2_000_000, 'image/jpeg');
    await t.http
      .post(`/v1/projects/${projectId}/media/${media.id}/complete`)
      .set(headers)
      .expect(200);

    return media.id;
  }

  it('uploads a photo with a presigned URL and confirms it', async () => {
    const { media, upload } = await startUpload();

    expect(media.status).toBe('pending');
    expect(upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } });
    expect(keyOf(upload.url)).toBe(
      `companies/${companyId}/projects/${projectId}/media/${media.id}.jpg`,
    );

    const early = await t.http
      .post(`/v1/projects/${projectId}/media/${media.id}/complete`)
      .set(headers)
      .expect(409);

    expect(early.body.code).toBe('upload_missing');

    t.storage.simulateUpload(keyOf(upload.url), 1_950_000, 'image/jpeg');
    const done = await t.http
      .post(`/v1/projects/${projectId}/media/${media.id}/complete`)
      .set(headers)
      .expect(200);

    expect(done.body).toMatchObject({ status: 'ready', byteSize: 1_950_000 });
    expect(done.body.url).toContain('signature=get');

    // Completing twice is harmless.
    await t.http
      .post(`/v1/projects/${projectId}/media/${media.id}/complete`)
      .set(headers)
      .expect(200);

    const list = await t.http.get(`/v1/projects/${projectId}/media`).set(headers).expect(200);

    expect(list.body.map((m: { id: string }) => m.id)).toContain(media.id);

    const history = await t.http
      .get(`/v1/audit-events?projectId=${projectId}&targetType=media`)
      .set(headers)
      .expect(200);

    expect(history.body.items.map((e: { action: string }) => e.action)).toContain('media.uploaded');
  });

  it('rejects a file that arrives with the wrong type, and deletes it', async () => {
    const { media, upload } = await startUpload();
    const key = keyOf(upload.url);

    t.storage.simulateUpload(key, 1000, 'application/pdf');
    const res = await t.http
      .post(`/v1/projects/${projectId}/media/${media.id}/complete`)
      .set(headers)
      .expect(422);

    expect(res.body.code).toBe('upload_rejected');
    expect(t.storage.objects.has(key)).toBe(false);

    const get = await t.http
      .get(`/v1/projects/${projectId}/media/${media.id}`)
      .set(headers)
      .expect(200);

    expect(get.body).toMatchObject({ status: 'failed', url: null });
  });

  it('refuses unsupported formats and oversized files up front', async () => {
    const heic = await t.http
      .post(`/v1/projects/${projectId}/media/uploads`)
      .set(headers)
      .send({ contentType: 'image/heic', byteSize: 1000 })
      .expect(422);

    expect(heic.body.code).toBe('validation_failed');

    const huge = await t.http
      .post(`/v1/projects/${projectId}/media/uploads`)
      .set(headers)
      .send({ contentType: 'image/jpeg', byteSize: 500 * 1024 * 1024 })
      .expect(413);

    expect(huge.body.code).toBe('file_too_large');
  });

  it('sets and clears the photo of a scene', async () => {
    const mediaId = await uploadedPhoto();
    const scene = await t.http
      .post(`/v1/projects/${projectId}/scenes`)
      .set(headers)
      .send({ name: 'Front yard' })
      .expect(201);
    const photoUrl = `/v1/projects/${projectId}/scenes/${scene.body.id}/photo`;

    const set = await t.http.put(photoUrl).set(headers).send({ mediaId, version: 1 }).expect(200);

    expect(set.body).toMatchObject({ photoMediaId: mediaId, version: 2 });

    const stale = await t.http.put(photoUrl).set(headers).send({ mediaId, version: 1 }).expect(409);

    expect(stale.body.code).toBe('version_conflict');

    const cleared = await t.http
      .put(photoUrl)
      .set(headers)
      .send({ mediaId: null, version: 2 })
      .expect(200);

    expect(cleared.body.photoMediaId).toBeNull();
  });

  it('only accepts a completed photo of the same project', async () => {
    const { media: pending } = await startUpload();
    const scene = await t.http
      .post(`/v1/projects/${projectId}/scenes`)
      .set(headers)
      .send({ name: 'Driveway' })
      .expect(201);
    const photoUrl = `/v1/projects/${projectId}/scenes/${scene.body.id}/photo`;

    const notReady = await t.http
      .put(photoUrl)
      .set(headers)
      .send({ mediaId: pending.id, version: 1 })
      .expect(409);

    expect(notReady.body.code).toBe('media_not_usable');

    const otherProject = await t.http
      .post('/v1/projects')
      .set(headers)
      .send({ name: 'Other job' })
      .expect(201);
    const otherPhoto = await t.http
      .post(`/v1/projects/${otherProject.body.id}/media/uploads`)
      .set(headers)
      .send(photo)
      .expect(201);

    await t.http
      .put(photoUrl)
      .set(headers)
      .send({ mediaId: otherPhoto.body.media.id, version: 1 })
      .expect(404);
  });

  it("keeps uploads within the caller's company and role", async () => {
    const viewer = newUser();
    const mallory = newUser();

    await addMember(t, companyId, viewer, 'viewer');
    const malloryCompany = await createCompany(t, mallory);

    await t.http
      .post(`/v1/projects/${projectId}/media/uploads`)
      .set({ ...viewer.auth, 'X-Company-Id': companyId })
      .send(photo)
      .expect(403);
    await t.http
      .get(`/v1/projects/${projectId}/media`)
      .set({ ...viewer.auth, 'X-Company-Id': companyId })
      .expect(200);
    await t.http
      .post(`/v1/projects/${projectId}/media/uploads`)
      .set({ ...mallory.auth, 'X-Company-Id': malloryCompany })
      .send(photo)
      .expect(404);
  });
});
