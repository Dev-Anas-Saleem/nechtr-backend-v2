import { and, eq } from 'drizzle-orm';

import { newId } from '../src/common/ids.js';
import { auditEvents, outbox } from '../src/database/schema/index.js';
import {
  addMember,
  createCatalogFixture,
  createTestApp,
  newUser,
  userId,
  type TestApp,
  type TestUser,
} from './helpers.js';
import { setUpProposalCompany, type ProposalSetup } from './proposal-helpers.js';

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

describe('install jobs (crew, checklist, photos, as-built)', () => {
  let t: TestApp;
  let s: ProposalSetup;
  let installer: TestUser;
  let installerHeaders: Record<string, string>;
  let installerId: string;
  let ownerId: string;
  let fixtureId: string;

  beforeAll(async () => {
    t = await createTestApp();
    s = await setUpProposalCompany(t);
    installer = newUser();
    await addMember(t, s.companyId, installer, 'installer');
    installerHeaders = { ...installer.auth, 'X-Company-Id': s.companyId };
    installerId = await userId(t, installer);
    ownerId = await userId(t, s.owner);
    fixtureId = await createCatalogFixture(t, { name: 'Bronze up light' });
  });
  afterAll(() => t.close());

  async function newProject(name: string): Promise<string> {
    const res = await t.http.post('/v1/projects').set(s.headers).send({ name }).expect(201);

    return res.body.id as string;
  }

  function job(id: string, headers = s.headers) {
    return t.http.get(`/v1/install-jobs/${id}`).set(headers).expect(200);
  }

  function keyOf(url: string): string {
    return new URL(url).pathname.slice(1);
  }

  it('plans the job with a crew and the built-in checklist, and books install days', async () => {
    const created = await t.http
      .post(`/v1/projects/${s.projectId}/install-jobs`)
      .set(s.headers)
      .send({ leadId: ownerId, crewIds: [installerId], notes: 'Gate code 4411' })
      .expect(201);

    expect(created.body).toMatchObject({
      projectId: s.projectId,
      status: 'planned',
      notes: 'Gate code 4411',
      crew: [
        { userId: ownerId, role: 'lead' },
        { userId: installerId, role: 'member' },
      ],
      progress: { done: 0, total: 11 },
      version: 1,
    });
    expect(created.body.checklist[0]).toMatchObject({
      section: 'Before you dig',
      title: 'Call 811 and wait for the utility marks',
      required: true,
      done: false,
    });

    await t.http
      .post(`/v1/projects/${s.projectId}/install-jobs`)
      .set(s.headers)
      .send({})
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('install_job_exists'));

    const booked = await t.http
      .post(`/v1/install-jobs/${created.body.id}/days`)
      .set(s.headers)
      .send({
        startsAt: '2027-03-02T14:00:00Z',
        endsAt: '2027-03-02T23:00:00Z',
        notifyClient: false,
      })
      .expect(201);

    expect(booked.body.days).toHaveLength(1);
    expect(booked.body.days[0]).toMatchObject({ type: 'install', projectId: s.projectId });
    expect(booked.body.days[0].assigneeIds).toEqual(expect.arrayContaining([ownerId, installerId]));
    expect(booked.body.days[0].assigneeIds).toHaveLength(2);

    const mine = await t.http.get('/v1/install-jobs?mine=true').set(installerHeaders).expect(200);

    expect(mine.body.items.map((item: Json) => item.id)).toContain(created.body.id);
    expect(mine.body.items.find((item: Json) => item.id === created.body.id)).toMatchObject({
      nextDayStartsAt: '2027-03-02T14:00:00.000Z',
    });
  });

  it('lets the crew tick steps, upload photos, log materials and record as-built changes', async () => {
    const [summary] = (
      await t.http.get(`/v1/projects/${s.projectId}/install-jobs`).set(s.headers).expect(200)
    ).body as Json[];
    const id = summary!.id as string;
    const first = summary!.checklist[0].id as string;

    // The plan the crew installs from: one light by the oak.
    const plan = await t.http
      .post(`/v1/projects/${s.projectId}/plan`)
      .set(s.headers)
      .send({ baseKind: 'blank', width: 120, height: 80 })
      .expect(201);
    const withLight = await t.http
      .post(`/v1/projects/${s.projectId}/plan/fixtures`)
      .set(s.headers)
      .send({ fixtureId, x: 10, y: 10, label: 'Oak' })
      .expect(201);
    const oak = (withLight.body.fixtures as Json[])[0]!.id as string;

    expect(plan.body.version).toBe(1);

    const ticked = await t.http
      .patch(`/v1/install-jobs/${id}/checklist/${first}`)
      .set(installerHeaders)
      .send({ done: true, note: 'Ticket 2027-0042' })
      .expect(200);

    expect(ticked.body).toMatchObject({ status: 'in_progress', progress: { done: 1 } });
    expect(ticked.body.checklist[0]).toMatchObject({
      done: true,
      doneBy: installerId,
      note: 'Ticket 2027-0042',
    });

    const photoId = newId();
    const started = await t.http
      .post(`/v1/install-jobs/${id}/photos`)
      .set(installerHeaders)
      .send({
        id: photoId,
        phase: 'before',
        caption: 'Front bed',
        checklistItemId: first,
        contentType: 'image/jpeg',
        byteSize: 1_000_000,
      })
      .expect(201);

    expect(started.body.photo).toMatchObject({
      id: photoId,
      phase: 'before',
      caption: 'Front bed',
      checklistItemId: first,
      media: { kind: 'install_photo', status: 'pending' },
    });

    t.storage.simulateUpload(keyOf(started.body.upload.url), 900_000, 'image/jpeg');

    const uploaded = await t.http
      .post(`/v1/install-jobs/${id}/photos/${photoId}/complete`)
      .set(installerHeaders)
      .expect(200);

    expect(uploaded.body.media).toMatchObject({ status: 'ready', byteSize: 900_000 });

    const material = await t.http
      .post(`/v1/install-jobs/${id}/materials`)
      .set(installerHeaders)
      .send({ description: '12/2 direct-burial cable', quantity: 85, unit: 'ft' })
      .expect(201);

    expect(material.body.materials).toEqual([
      expect.objectContaining({ itemType: 'custom', quantity: 85, unit: 'ft' }),
    ]);

    // Moved the oak light 2 units north (a root was in the way), added one at the steps.
    const moved = await t.http
      .post(`/v1/install-jobs/${id}/as-built`)
      .set(installerHeaders)
      .send({ kind: 'moved', planFixtureId: oak, x: 10, y: 8, note: 'Root in the way' })
      .expect(201);

    expect(moved.body.asBuilt).toEqual([
      expect.objectContaining({ kind: 'moved', planFixtureId: oak, applied: true }),
    ]);

    await t.http
      .post(`/v1/install-jobs/${id}/as-built`)
      .set(installerHeaders)
      .send({ kind: 'added', fixtureId, x: 40, y: 20, label: 'Steps' })
      .expect(201);
    await t.http
      .post(`/v1/install-jobs/${id}/as-built`)
      .set(installerHeaders)
      .send({ kind: 'moved', planFixtureId: oak })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('as_built_invalid'));

    const after = await t.http.get(`/v1/projects/${s.projectId}/plan`).set(s.headers).expect(200);
    const fixtures = after.body.fixtures as Json[];

    expect(fixtures).toHaveLength(2);
    expect(fixtures.find((f) => f.id === oak)).toMatchObject({ x: 10, y: 8 });
    expect(fixtures.find((f) => f.id !== oak)).toMatchObject({ x: 40, y: 20, label: 'Steps' });

    const audit = await t.db.system((tx) =>
      tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(and(eq(auditEvents.companyId, s.companyId), eq(auditEvents.targetId, id))),
    );

    expect(audit.map((row) => row.action)).toEqual(
      expect.arrayContaining([
        'install_job.created',
        'install_job.started',
        'install_job.checklist_item_done',
        'install_job.material_added',
        'install_job.as_built_recorded',
      ]),
    );
  });

  it('completes only when every required step is ticked, and moves the project to installed', async () => {
    const id = (
      await t.http.get(`/v1/projects/${s.projectId}/install-jobs`).set(s.headers).expect(200)
    ).body[0].id as string;
    let current = (await job(id)).body as Json;

    const blocked = await t.http
      .post(`/v1/install-jobs/${id}/complete`)
      .set(installerHeaders)
      .send({ version: current.version })
      .expect(409);

    expect(blocked.body.code).toBe('checklist_incomplete');
    expect(blocked.body.itemIds).toHaveLength(7);

    for (const item of current.checklist as Json[]) {
      if (item.required && !item.done) {
        await t.http
          .patch(`/v1/install-jobs/${id}/checklist/${item.id}`)
          .set(installerHeaders)
          .send({ done: true })
          .expect(200);
      }
    }

    current = (await job(id)).body as Json;

    expect(current.progress.requiredLeft).toBe(0);

    const done = await t.http
      .post(`/v1/install-jobs/${id}/complete`)
      .set(installerHeaders)
      .send({ version: current.version, notes: 'All lights on, client happy' })
      .expect(200);

    expect(done.body).toMatchObject({
      status: 'completed',
      completionNotes: 'All lights on, client happy',
    });
    expect(done.body.completedAt).toEqual(expect.any(String));

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    expect(project.body.stage).toBe('installed');

    const published = await t.db.system((tx) =>
      tx
        .select({ payload: outbox.payload })
        .from(outbox)
        .where(and(eq(outbox.topic, 'domain.event'), eq(outbox.companyId, s.companyId))),
    );
    const completed = published
      .map((row) => row.payload as Json)
      .filter((payload) => payload.type === 'install.completed');

    expect(completed).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ installJobId: id, asBuiltChanges: 2 }),
      }),
    ]);

    await t.http
      .patch(`/v1/install-jobs/${id}/checklist/${current.checklist[1].id}`)
      .set(installerHeaders)
      .send({ done: true })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('install_job_completed'));

    // Night and after photos can still be added once the job is done.
    await t.http
      .post(`/v1/install-jobs/${id}/photos`)
      .set(installerHeaders)
      .send({ phase: 'night', contentType: 'image/jpeg', byteSize: 1_000_000 })
      .expect(201);
  });

  it('keeps installers to their own crews and lets admins cancel and replace a job', async () => {
    const projectId = await newProject('Rivera backyard');
    const created = await t.http
      .post(`/v1/projects/${projectId}/install-jobs`)
      .set(s.headers)
      .send({ leadId: ownerId })
      .expect(201);
    const id = created.body.id as string;

    await t.http
      .post(`/v1/projects/${projectId}/install-jobs`)
      .set(installerHeaders)
      .send({})
      .expect(403);
    await t.http
      .post(`/v1/install-jobs/${id}/start`)
      .set(installerHeaders)
      .expect(403)
      .expect((res) => expect(res.body.code).toBe('not_on_crew'));

    const mine = await t.http.get('/v1/install-jobs?mine=true').set(installerHeaders).expect(200);

    expect(mine.body.items.map((item: Json) => item.id)).not.toContain(id);

    const cancelled = await t.http
      .post(`/v1/install-jobs/${id}/cancel`)
      .set(s.headers)
      .send({ version: created.body.version, reason: 'Client moved the date to spring' })
      .expect(200);

    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      cancelReason: 'Client moved the date to spring',
    });

    await t.http
      .post(`/v1/projects/${projectId}/install-jobs`)
      .set(s.headers)
      .send({ crewIds: [installerId] })
      .expect(201);
  });

  it("copies the company's default checklist template into new jobs", async () => {
    await t.http
      .post('/v1/checklist-templates')
      .set(installerHeaders)
      .send({ name: 'Nope', items: [{ title: 'x' }] })
      .expect(403);

    const template = await t.http
      .post('/v1/checklist-templates')
      .set(s.headers)
      .send({
        name: 'Small job',
        isDefault: true,
        items: [
          { section: 'Prep', title: 'Locate utilities', required: true },
          { title: 'Photos' },
        ],
      })
      .expect(201);

    expect(template.body).toMatchObject({ name: 'Small job', isDefault: true });

    const listed = await t.http.get('/v1/checklist-templates').set(installerHeaders).expect(200);

    expect(listed.body.map((row: Json) => row.id)).toContain(template.body.id);

    const projectId = await newProject('Chen front yard');
    const created = await t.http
      .post(`/v1/projects/${projectId}/install-jobs`)
      .set(s.headers)
      .send({})
      .expect(201);

    expect(created.body.checklist.map((item: Json) => [item.title, item.required])).toEqual([
      ['Locate utilities', true],
      ['Photos', false],
    ]);

    const extra = await t.http
      .post(`/v1/install-jobs/${created.body.id}/checklist`)
      .set(s.headers)
      .send({ title: 'Trim the hedge back', required: true })
      .expect(201);

    expect(extra.body.progress).toMatchObject({ total: 3, requiredLeft: 2 });

    await t.http.delete(`/v1/checklist-templates/${template.body.id}`).set(s.headers).expect(204);
  });
});
