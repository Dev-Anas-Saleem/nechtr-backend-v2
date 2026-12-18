import type { VoiceItem } from '../../database/schema/index.js';
import { needsNickname } from './voice.service.js';

function item(matches: VoiceItem['matches']): VoiceItem {
  return { index: 0, raw: 'x', quantity: 1, phrase: 'x', matches };
}

describe('needsNickname', () => {
  const top = { fixtureId: 'a', score: 0.9, reason: 'name' as const };

  it('skips a confident top match', () => {
    expect(needsNickname(item([{ ...top, confidence: 'high' }]), 'a')).toBe(false);
  });

  it('learns from a different pick, an unsure match or no match', () => {
    expect(needsNickname(item([{ ...top, confidence: 'high' }]), 'b')).toBe(true);
    expect(needsNickname(item([{ ...top, confidence: 'medium' }]), 'a')).toBe(true);
    expect(needsNickname(item([]), 'a')).toBe(true);
  });
});
