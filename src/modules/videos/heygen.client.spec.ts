import { toVideo } from './heygen.client.js';

describe('HeyGen responses', () => {
  it('reads a finished v3 video', () => {
    expect(
      toVideo('v1', {
        status: 'completed',
        video_url: 'https://files.heygen.ai/v1.mp4',
        duration: 41.6,
      }),
    ).toEqual({
      id: 'v1',
      status: 'completed',
      videoUrl: 'https://files.heygen.ai/v1.mp4',
      durationSeconds: 41.6,
      failureCode: null,
      failureMessage: null,
    });
  });

  it('treats an unknown status as still processing', () => {
    expect(toVideo('v2', { status: 'rendering_magic' }).status).toBe('processing');
    expect(toVideo('v3', {}).status).toBe('processing');
  });
});
