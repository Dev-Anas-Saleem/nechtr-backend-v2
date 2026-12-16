import { getJobDefinition, retryDelayMs } from './job-definitions.js';

describe('job definitions', () => {
  it('backs off exponentially with a cap', () => {
    expect(retryDelayMs(1)).toBe(5_000);
    expect(retryDelayMs(2)).toBe(10_000);
    expect(retryDelayMs(3)).toBe(20_000);
    expect(retryDelayMs(20)).toBe(300_000);
  });

  it('knows registered types only', () => {
    expect(getJobDefinition('system.noop')?.queue).toBe('system');
    expect(getJobDefinition('nope')).toBeUndefined();
  });
});
