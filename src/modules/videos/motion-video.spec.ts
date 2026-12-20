import { buildMotionInput, buildMotionPrompt, supportsEndFrame } from './motion-video.js';

describe('motion video helpers', () => {
  it('maps a lights-on clip onto Kling start and end frames in pro mode', () => {
    expect(
      buildMotionInput('kwaivgi/kling-v2.1', {
        prompt: 'p',
        startImageUrl: 'https://x/day.jpg',
        endImageUrl: 'https://x/night.jpg',
        durationSeconds: 5,
      }),
    ).toMatchObject({
      prompt: 'p',
      start_image: 'https://x/day.jpg',
      end_image: 'https://x/night.jpg',
      mode: 'pro',
      duration: 5,
    });
  });

  it('uses standard mode and no end frame for a night drift', () => {
    const input = buildMotionInput('kwaivgi/kling-v2.1', {
      prompt: 'p',
      startImageUrl: 'https://x/night.jpg',
      endImageUrl: null,
      durationSeconds: 10,
    });

    expect(input).toMatchObject({ mode: 'standard', duration: 10 });
    expect(input).not.toHaveProperty('end_image');
  });

  it('knows which models can end on a frame', () => {
    expect(supportsEndFrame('kwaivgi/kling-v2.1')).toBe(true);
    expect(supportsEndFrame('someone/other-model')).toBe(false);
  });

  it('asks the model to keep the design as it is', () => {
    for (const style of ['lights_on', 'night_drift'] as const) {
      expect(buildMotionPrompt(style)).toContain('Do not add, remove or move any lights');
    }
  });
});
