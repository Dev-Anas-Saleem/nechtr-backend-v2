import { createTestApp, type TestApp } from './helpers.js';

describe('health', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(() => t.close());

  it('reports liveness without auth', async () => {
    await t.http.get('/health/live').expect(200, { status: 'ok' });
  });

  it('reports database and Redis readiness', async () => {
    const res = await t.http.get('/health/ready').expect(200);

    expect(res.body).toEqual({ status: 'ok', checks: { database: 'up', redis: 'up' } });
  });

  it('echoes a request id', async () => {
    const res = await t.http.get('/health/live').set('X-Request-Id', 'abc-123').expect(200);

    expect(res.headers['x-request-id']).toBe('abc-123');
  });

  it('serves the OpenAPI document', async () => {
    const res = await t.http.get('/docs/openapi.json').expect(200);

    expect(res.body.paths).toHaveProperty('/v1/companies');
    expect(res.body.paths).toHaveProperty('/v1/jobs/{id}');
  });
});
