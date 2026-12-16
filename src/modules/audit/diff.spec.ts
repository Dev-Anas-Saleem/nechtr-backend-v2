import { diffChanges } from './diff.js';

describe('diffChanges', () => {
  it('lists only changed fields', () => {
    expect(
      diffChanges(
        { name: 'Glow Co', settings: { units: 'ft' } },
        { name: 'Glow Co', settings: { units: 'm' } },
      ),
    ).toEqual({ settings: { from: { units: 'ft' }, to: { units: 'm' } } });
  });

  it('treats a missing before as a create', () => {
    expect(diffChanges(null, { name: 'Glow Co' })).toEqual({ name: { from: null, to: 'Glow Co' } });
  });

  it('treats a missing after as a delete', () => {
    expect(diffChanges({ name: 'Glow Co' }, null)).toEqual({ name: { from: 'Glow Co', to: null } });
  });

  it('ignores bookkeeping fields', () => {
    expect(
      diffChanges({ version: 1, updatedAt: new Date(0) }, { version: 2, updatedAt: new Date() }),
    ).toEqual({});
  });
});
