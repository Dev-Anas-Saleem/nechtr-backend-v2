import { buildModelInput, firstOutputUrl } from './replicate.client.js';

describe('Replicate helpers', () => {
  it('maps prompt and photo onto Flux Kontext inputs', () => {
    expect(
      buildModelInput('black-forest-labs/flux-kontext-pro', 'night', 'https://x/p.jpg'),
    ).toEqual({
      prompt: 'night',
      input_image: 'https://x/p.jpg',
      aspect_ratio: 'match_input_image',
      output_format: 'jpg',
      safety_tolerance: 2,
    });
  });

  it('reads one URL or the first of a list', () => {
    expect(firstOutputUrl('https://replicate.delivery/a.jpg')).toBe(
      'https://replicate.delivery/a.jpg',
    );
    expect(firstOutputUrl(['https://replicate.delivery/b.jpg'])).toBe(
      'https://replicate.delivery/b.jpg',
    );
    expect(firstOutputUrl(null)).toBeNull();
    expect(firstOutputUrl(['file:///etc/passwd'])).toBeNull();
    expect(firstOutputUrl('https://evil.example/replicate.delivery/a.jpg')).toBeNull();
    expect(firstOutputUrl('https://pbxt.replicate.delivery/c.jpg')).toBe(
      'https://pbxt.replicate.delivery/c.jpg',
    );
  });
});
