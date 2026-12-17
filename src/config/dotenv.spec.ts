import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { loadDotEnv } from './dotenv.js';

describe('loadDotEnv', () => {
  it('fills missing values from the file and keeps ones already set', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'nechtr-env-')), '.env');

    writeFileSync(file, 'NECHTR_TEST_A=from-file\nNECHTR_TEST_B=from-file\n');
    process.env.NECHTR_TEST_B = 'already-set';

    loadDotEnv(file);

    expect(process.env.NECHTR_TEST_A).toBe('from-file');
    expect(process.env.NECHTR_TEST_B).toBe('already-set');

    delete process.env.NECHTR_TEST_A;
    delete process.env.NECHTR_TEST_B;
  });

  it('does nothing when the file is missing', () => {
    expect(() => loadDotEnv('/nonexistent/.env')).not.toThrow();
  });
});
