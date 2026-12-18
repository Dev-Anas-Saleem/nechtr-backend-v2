import { loadEnv } from '../../config/env.js';
import { S3ObjectStorage } from './s3-object-storage.js';

describe('S3ObjectStorage', () => {
  const env = loadEnv({
    DATABASE_URL: 'postgres://a:b@localhost/x',
    DATABASE_SYSTEM_URL: 'postgres://a:b@localhost/x',
    REDIS_URL: 'redis://localhost',
    AUTH_MODE: 'dev',
    S3_BUCKET: 'nechtr-media-test',
    AWS_REGION: 'us-west-2',
  });

  beforeAll(() => {
    process.env.AWS_ACCESS_KEY_ID ??= 'AKIDEXAMPLE';
    process.env.AWS_SECRET_ACCESS_KEY ??= 'secret';
  });

  it('presigns an upload that pins the content type', async () => {
    const storage = new S3ObjectStorage(env);
    const upload = await storage.presignUpload('companies/c/projects/p/media/m.jpg', 'image/jpeg');
    const url = new URL(upload.url);

    expect(url.hostname).toBe('nechtr-media-test.s3.us-west-2.amazonaws.com');
    expect(url.pathname).toBe('/companies/c/projects/p/media/m.jpg');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
    expect(upload).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/jpeg' } });
  });

  it('signs with S3_PUBLIC_ENDPOINT when the server reaches the store elsewhere', async () => {
    const storage = new S3ObjectStorage({
      ...env,
      S3_ENDPOINT: 'http://s3:9090',
      S3_PUBLIC_ENDPOINT: 'http://localhost:9090',
      S3_FORCE_PATH_STYLE: true,
    });
    const download = new URL((await storage.presignDownload('k.jpg')).url);

    expect(download.origin).toBe('http://localhost:9090');
    expect(download.pathname).toBe('/nechtr-media-test/k.jpg');
  });

  it('refuses to sign without a bucket', async () => {
    const storage = new S3ObjectStorage({ ...env, S3_BUCKET: undefined });

    await expect(storage.presignDownload('k')).rejects.toMatchObject({
      code: 'storage_not_configured',
    });
  });
});
