import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';

import { controllerCommands, lightingControllers } from '../src/database/schema/index.js';
import { ControllerStatusScanner } from '../src/modules/controls/controller-status.js';
import { FakeControllerProvider } from '../src/modules/controls/providers/fake-controller.provider.js';
import {
  addMember,
  createTestApp,
  newUser,
  waitFor,
  type TestApp,
  type TestUser,
} from './helpers.js';
import { setUpProposalCompany, type ProposalSetup } from './proposal-helpers.js';

// Responses are read loosely here; the DTOs describe them.
// oxlint-disable-next-line typescript/no-explicit-any
type Json = Record<string, any>;

const DALLAS = { latitude: 32.7767, longitude: -96.797 };
// The test database outlives a run, and a device links to one company at a time.
const SERIAL = `FAKE-4CH-${randomUUID().slice(0, 8).toUpperCase()}`;

describe('smart controls: linking, zones, remote control, schedules and status', () => {
  let t: TestApp;
  let s: ProposalSetup;
  let installer: TestUser;
  let installerHeaders: Record<string, string>;
  let viewerHeaders: Record<string, string>;
  let propertyId: string;
  let controller: Json;
  let planZoneId: string;

  beforeAll(async () => {
    t = await createTestApp({ worker: true });
    s = await setUpProposalCompany(t);
    installer = newUser();
    await addMember(t, s.companyId, installer, 'installer');
    installerHeaders = { ...installer.auth, 'X-Company-Id': s.companyId };

    const viewer = newUser();

    await addMember(t, s.companyId, viewer, 'viewer');
    viewerHeaders = { ...viewer.auth, 'X-Company-Id': s.companyId };

    const project = await t.http.get(`/v1/projects/${s.projectId}`).set(s.headers).expect(200);

    propertyId = project.body.propertyId;

    const property = await t.http
      .get(`/v1/customers/${s.customerId}/properties/${propertyId}`)
      .set(s.headers)
      .expect(200);

    await t.http
      .patch(`/v1/customers/${s.customerId}/properties/${propertyId}`)
      .set(s.headers)
      .send({ version: property.body.version, addressLine1: '1 Elm St', ...DALLAS })
      .expect(200);

    await t.http.post(`/v1/projects/${s.projectId}/plan`).set(s.headers).send({}).expect(201);

    const plan = await t.http
      .post(`/v1/projects/${s.projectId}/plan/zones`)
      .set(s.headers)
      .send({
        name: 'Front yard',
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      })
      .expect(201);

    planZoneId = (plan.body.zones as Json[])[0]!.id;
  });
  afterAll(() => t.close());

  const commandDone = (id: string) =>
    waitFor(async () => {
      const res = await t.http.get(`/v1/controllers/${controller.id}/commands`).set(s.headers);
      const command = (res.body as Json[]).find((c) => c.id === id);

      return command && command.status !== 'queued' ? command : undefined;
    });

  it('lists the makers that can be linked', async () => {
    const res = await t.http.get('/v1/control-providers').set(viewerHeaders).expect(200);

    expect(res.body).toEqual([{ id: 'fake', label: expect.any(String) }]);
  });

  it('links a controller with its pairing code, adds it to the register and reads its state', async () => {
    const base = `/v1/properties/${propertyId}/controllers`;
    const body = {
      provider: 'fake',
      serialNumber: SERIAL,
      pairingCode: '482913',
      projectId: s.projectId,
      location: 'Garage wall',
    };

    await t.http.post(base).set(viewerHeaders).send(body).expect(403);
    await t.http
      .post(base)
      .set(installerHeaders)
      .send({ ...body, pairingCode: '000000' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('invalid_pairing'));
    await t.http
      .post(base)
      .set(installerHeaders)
      .send({ ...body, serialNumber: 'LX-1' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('device_not_found'));
    await t.http
      .post(base)
      .set(installerHeaders)
      .send({ ...body, provider: 'acme' })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('provider_not_available'));

    const linked = await t.http.post(base).set(installerHeaders).send(body).expect(201);

    controller = linked.body;
    expect(controller).toMatchObject({
      provider: 'fake',
      serialNumber: SERIAL,
      status: 'linked',
      connection: 'unknown',
      timezone: 'America/Chicago',
      scheduleSync: 'none',
      projectId: s.projectId,
      client: { customerId: s.customerId },
    });
    expect(controller.zones.map((zone: Json) => zone.name)).toEqual([
      'Zone 1',
      'Zone 2',
      'Zone 3',
      'Zone 4',
    ]);

    const asset = await t.http
      .get(`/v1/assets/${controller.assetId}`)
      .set(installerHeaders)
      .expect(200);

    expect(asset.body).toMatchObject({
      kind: 'controller',
      serialNumber: SERIAL,
      label: 'Garage wall',
    });

    // The first refresh reports it online with every zone off.
    const online = await waitFor(async () => {
      const res = await t.http.get(`/v1/controllers/${controller.id}`).set(s.headers);

      return res.body.connection === 'online' ? (res.body as Json) : undefined;
    });

    expect(online.zones.every((zone: Json) => zone.on === false)).toBe(true);
    expect(online.recentCommands).toMatchObject([{ kind: 'refresh', status: 'succeeded' }]);

    // The same device can't be linked twice, here or by another company.
    await t.http
      .post(base)
      .set(installerHeaders)
      .send(body)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('controller_already_linked'));
  });

  it('names zones and matches them to the lighting plan', async () => {
    const zone = controller.zones[0];
    const url = `/v1/controllers/${controller.id}/zones/${zone.id}`;

    await t.http
      .patch(url)
      .set(installerHeaders)
      .send({ version: zone.version, planZoneId: controller.id })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('plan_zone_not_found'));

    const named = await t.http
      .patch(url)
      .set(installerHeaders)
      .send({ version: zone.version, name: 'Front yard', planZoneId })
      .expect(200);

    expect(named.body).toMatchObject({ name: 'Front yard', planZoneId, version: zone.version + 1 });
  });

  it('switches zones remotely and records the state the controller reports', async () => {
    const [front, back, , path] = controller.zones as Json[];
    const url = `/v1/controllers/${controller.id}/commands`;

    await t.http.post(url).set(viewerHeaders).send({ kind: 'all_on' }).expect(403);
    await t.http
      .post(url)
      .set(s.headers)
      .send({ kind: 'set_zones', zones: [{ zoneId: controller.id, on: true }] })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('zone_not_on_controller'));

    const sent = await t.http
      .post(url)
      .set(s.headers)
      .send({
        kind: 'set_zones',
        zones: [
          { zoneId: front!.id, on: true, level: 60 },
          { zoneId: path!.id, on: true },
        ],
      })
      .expect(202);

    expect(sent.body).toMatchObject({ kind: 'set_zones', status: 'queued' });
    expect(await commandDone(sent.body.id)).toMatchObject({ status: 'succeeded' });

    const after = await t.http.get(`/v1/controllers/${controller.id}`).set(s.headers).expect(200);
    const states = Object.fromEntries(
      (after.body.zones as Json[]).map((zone) => [zone.id, [zone.on, zone.level]]),
    );

    expect(states[front!.id]).toEqual([true, 60]);
    expect(states[path!.id]).toEqual([true, 100]);
    expect(states[back!.id]).toEqual([false, 0]);

    const off = await t.http.post(url).set(s.headers).send({ kind: 'all_off' }).expect(202);

    await commandDone(off.body.id);

    const dark = await t.http.get(`/v1/controllers/${controller.id}`).set(s.headers).expect(200);

    expect((dark.body.zones as Json[]).every((zone) => zone.on === false)).toBe(true);
  });

  it('saves schedules, pushes them to the controller and previews sunset times', async () => {
    const created = await t.http
      .post(`/v1/controllers/${controller.id}/schedules`)
      .set(installerHeaders)
      .send({
        name: 'Dusk to 11',
        on: { trigger: 'sunset', offsetMinutes: 15 },
        off: { trigger: 'time', time: '23:00' },
        level: 80,
      })
      .expect(201);

    expect(created.body).toMatchObject({
      days: [0, 1, 2, 3, 4, 5, 6],
      on: { trigger: 'sunset', time: null, offsetMinutes: 15 },
      off: { trigger: 'time', time: '23:00', offsetMinutes: 0 },
      zoneIds: [],
    });

    await t.http
      .post(`/v1/controllers/${controller.id}/schedules`)
      .set(installerHeaders)
      .send({ name: 'Bad', on: { trigger: 'time' }, off: { trigger: 'sunrise' } })
      .expect(422)
      .expect((res) => expect(res.body.code).toBe('time_required'));

    const synced = await waitFor(async () => {
      const res = await t.http.get(`/v1/controllers/${controller.id}`).set(s.headers);

      return res.body.scheduleSync === 'synced' ? (res.body as Json) : undefined;
    });

    expect(synced.schedulesSyncedAt).toEqual(expect.any(String));

    const [row] = await t.db.system((tx) =>
      tx.select().from(lightingControllers).where(eq(lightingControllers.id, controller.id)),
    );
    const program = FakeControllerProvider.programOf(row!.externalId);

    expect(program).toMatchObject({
      timezone: 'America/Chicago',
      location: DALLAS,
      schedules: [
        {
          name: 'Dusk to 11',
          on: { trigger: 'sunset', offsetMinutes: 15 },
          off: { trigger: 'time', time: '23:00' },
          level: 80,
          channels: [1, 2, 3, 4],
        },
      ],
    });

    const preview = await t.http
      .get(`/v1/controllers/${controller.id}/schedule-preview?days=3`)
      .set(viewerHeaders)
      .expect(200);

    expect(preview.body).toHaveLength(3);

    for (const run of preview.body as Json[]) {
      expect(run).toMatchObject({ name: 'Dusk to 11', note: null });
      expect(Date.parse(run.offAt)).toBeGreaterThan(Date.parse(run.onAt));
    }

    // Switching it off pushes the program again, now empty.
    const updated = await t.http
      .patch(`/v1/controller-schedules/${created.body.id}`)
      .set(installerHeaders)
      .send({ version: created.body.version, active: false })
      .expect(200);

    expect(updated.body.active).toBe(false);
    await waitFor(async () =>
      FakeControllerProvider.programOf(row!.externalId)?.schedules.length === 0 ? true : undefined,
    );
  });

  it('notices when a controller goes offline and comes back, and tells whoever linked it', async () => {
    const [row] = await t.db.system((tx) =>
      tx.select().from(lightingControllers).where(eq(lightingControllers.id, controller.id)),
    );
    const scan = () => t.app.get(ControllerStatusScanner).scan();
    const recheck = () =>
      t.db.system((tx) =>
        tx
          .update(lightingControllers)
          .set({ lastCheckedAt: null })
          .where(eq(lightingControllers.id, controller.id)),
      );

    FakeControllerProvider.setOnline(row!.externalId, false);
    await recheck();
    expect(await scan()).toBeGreaterThanOrEqual(1);
    // Checked once per interval: an immediate second scan queues nothing for it.
    await scan();

    const offline = await waitFor(async () => {
      const res = await t.http.get('/v1/controllers?connection=offline').set(s.headers);

      return (res.body as Json[]).find((c) => c.id === controller.id);
    });

    expect(offline.offlineSince).toEqual(expect.any(String));

    const notice = await waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(installerHeaders);

      return (res.body.items as Json[]).find((n) => n.type === 'controller.offline');
    });

    expect(notice.title).toMatch(/Controller offline/);

    FakeControllerProvider.setOnline(row!.externalId, true);
    await recheck();
    await scan();

    await waitFor(async () => {
      const res = await t.http.get(`/v1/controllers/${controller.id}`).set(s.headers);

      return res.body.connection === 'online' && res.body.offlineSince === null ? true : undefined;
    });
    await waitFor(async () => {
      const res = await t.http.get('/v1/notifications').set(installerHeaders);

      return (res.body.items as Json[]).find((n) => n.type === 'controller.online');
    });
  });

  it('unlinks a controller, keeping its history, and refuses commands after', async () => {
    await t.http
      .post(`/v1/controllers/${controller.id}/unlink`)
      .set(viewerHeaders)
      .send({})
      .expect(403);

    const unlinked = await t.http
      .post(`/v1/controllers/${controller.id}/unlink`)
      .set(installerHeaders)
      .send({ reason: 'Client replaced the hub' })
      .expect(200);

    expect(unlinked.body).toMatchObject({
      status: 'unlinked',
      unlinkReason: 'Client replaced the hub',
    });

    await t.http
      .post(`/v1/controllers/${controller.id}/commands`)
      .set(s.headers)
      .send({ kind: 'refresh' })
      .expect(409)
      .expect((res) => expect(res.body.code).toBe('controller_unlinked'));

    const history = await t.db.system((tx) =>
      tx
        .select()
        .from(controllerCommands)
        .where(eq(controllerCommands.controllerId, controller.id)),
    );

    expect(history.length).toBeGreaterThanOrEqual(5);

    // The device is free to link again (a new row, the old one stays for the record).
    const again = await t.http
      .post(`/v1/properties/${propertyId}/controllers`)
      .set(installerHeaders)
      .send({ provider: 'fake', serialNumber: SERIAL, pairingCode: '482913' })
      .expect(201);

    expect(again.body.id).not.toBe(controller.id);

    const audit = await t.http
      .get(`/v1/audit-events?projectId=${s.projectId}&limit=100`)
      .set(s.headers)
      .expect(200);
    const actions = new Set((audit.body.items as Json[]).map((e) => e.action));

    for (const action of [
      'controller.linked',
      'controller.zone_updated',
      'controller.command_sent',
      'controller.command_succeeded',
      'controller.schedule_created',
      'controller.unlinked',
    ]) {
      expect(actions).toContain(action);
    }
  });
});
