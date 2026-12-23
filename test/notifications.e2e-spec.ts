import { eq } from 'drizzle-orm';

import { deviceTokens } from '../src/database/schema/index.js';
import { succeeded } from './fakes/fake-replicate.js';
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
  type TestUser,
} from './helpers.js';

interface Notification {
  id: string;
  type: string;
  title: string;
  data: Record<string, string>;
  readAt: string | null;
}

describe('notifications when a render finishes', () => {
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

  async function render(asHeaders = headers): Promise<{ renderId: string; projectId: string }> {
    const { projectId, sceneId } = await createSceneWithPhoto(t, headers);

    await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/placements`)
      .set(headers)
      .send({ fixtureId, x: 0.5, y: 0.5 })
      .expect(201);
    const res = await t.http
      .post(`/v1/projects/${projectId}/scenes/${sceneId}/renders`)
      .set(asHeaders)
      .expect(202);

    return { renderId: res.body.render.id as string, projectId };
  }

  async function notificationFor(
    renderId: string,
    asHeaders = headers,
  ): Promise<{ item: Notification; unreadCount: number }> {
    return waitFor(
      async () => {
        const res = await t.http.get('/v1/notifications').set(asHeaders);
        const item = (res.body.items as Notification[] | undefined)?.find(
          (n) => n.data.renderId === renderId,
        );

        return item ? { item, unreadCount: res.body.unreadCount as number } : undefined;
      },
      { timeoutMs: 25_000 },
    );
  }

  it('notifies the requester in the app and by push', async () => {
    t.replicate.reset([succeeded()]);
    const device = await t.http
      .post('/v1/me/devices')
      .set(owner.auth)
      .send({ token: `fcm-token-${owner.uid}`, platform: 'ios' })
      .expect(200);

    const { renderId, projectId } = await render();
    const { item, unreadCount } = await notificationFor(renderId);

    expect(item).toMatchObject({
      type: 'render.succeeded',
      title: 'Your night render is ready',
      data: { renderId, projectId },
      readAt: null,
    });
    expect(unreadCount).toBeGreaterThanOrEqual(1);

    const push = await waitFor(async () =>
      t.push.sent.find((p) => p.message.data.renderId === renderId),
    );

    expect(push.tokens).toEqual([`fcm-token-${owner.uid}`]);
    expect(push.message.data.notificationId).toBe(item.id);

    await t.http.post(`/v1/notifications/${item.id}/read`).set(headers).expect(204);
    const unread = await t.http.get('/v1/notifications?unreadOnly=true').set(headers).expect(200);

    expect(unread.body.items.map((n: Notification) => n.id)).not.toContain(item.id);

    await t.http.delete(`/v1/me/devices/${device.body.id}`).set(owner.auth).expect(204);
  });

  it('tells the requester when a render fails', async () => {
    t.replicate.reset([{ status: 'failed', output: null, error: 'bad image' }]);
    const { renderId } = await render();
    const { item } = await notificationFor(renderId);

    expect(item.type).toBe('render.failed');
  });

  it('notifies only the person who asked, and drops devices that are gone', async () => {
    t.replicate.reset([succeeded()]);
    const sales = newUser();

    await addMember(t, companyId, sales, 'sales');
    await allowAi(t, sales);
    const salesHeaders = { ...sales.auth, 'X-Company-Id': companyId };
    const token = `gone-token-${sales.uid}`;

    await t.http.post('/v1/me/devices').set(sales.auth).send({ token, platform: 'android' });
    t.push.invalid.add(token);

    const { renderId } = await render(salesHeaders);

    await notificationFor(renderId, salesHeaders);
    const ownerView = await t.http.get('/v1/notifications').set(headers).expect(200);

    expect(ownerView.body.items.some((n: Notification) => n.data.renderId === renderId)).toBe(
      false,
    );

    await waitFor(async () => {
      const rows = await t.db.system((tx) =>
        tx.select().from(deviceTokens).where(eq(deviceTokens.token, token)),
      );

      return rows.length === 0 ? true : undefined;
    });
  });

  it('marks everything read', async () => {
    await t.http.post('/v1/notifications/read-all').set(headers).expect(204);
    const res = await t.http.get('/v1/notifications').set(headers).expect(200);

    expect(res.body.unreadCount).toBe(0);
  });
});
