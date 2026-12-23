import { aiDisclosures } from './ai-disclosures.js';

const env = {
  REPLICATE_RENDER_MODEL: 'black-forest-labs/flux-kontext-pro',
  REPLICATE_VIDEO_MODEL: 'kwaivgi/kling-v2.1',
  VOICE_PARSER: 'rules' as const,
};
const byFeature = (settings: Parameters<typeof aiDisclosures>[0]) =>
  new Map(aiDisclosures(settings).map((disclosure) => [disclosure.feature, disclosure]));

describe('aiDisclosures', () => {
  it('names every company that gets the data, with its privacy policy', () => {
    const all = byFeature(env);

    expect(all.get('night_render')!.recipients.map(({ name }) => name)).toEqual([
      'Replicate',
      'Black Forest Labs',
    ]);
    expect(all.get('motion_video')!.recipients.map(({ name }) => name)).toEqual([
      'Replicate',
      'Kling AI (Kuaishou)',
    ]);
    expect(all.get('presenter_video')!.recipients.map(({ name }) => name)).toEqual(['HeyGen']);

    for (const { recipients, dataSent } of all.values()) {
      expect(dataSent.length).toBeGreaterThan(0);
      expect(recipients.every(({ privacyUrl }) => privacyUrl.startsWith('https://'))).toBe(true);
    }
  });

  it('asks about voice lists only when they leave Nechtr', () => {
    expect(byFeature(env).has('voice_list')).toBe(false);
    expect(byFeature({ ...env, VOICE_PARSER: 'anthropic' }).has('voice_list')).toBe(true);
  });

  it('has a new version when another company gets the data, not for its next model', () => {
    const version = (REPLICATE_RENDER_MODEL: string) =>
      byFeature({ ...env, REPLICATE_RENDER_MODEL }).get('night_render')!.version;

    expect(version('black-forest-labs/flux-next')).toBe(version(env.REPLICATE_RENDER_MODEL));
    expect(version('someone-else/their-model')).not.toBe(version(env.REPLICATE_RENDER_MODEL));
  });
});
