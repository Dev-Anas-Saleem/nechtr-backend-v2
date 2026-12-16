import { HttpStatus, NotFoundException } from '@nestjs/common';

import { AppError } from './app-error.js';
import { toProblemDetails } from './problem-details.filter.js';

describe('toProblemDetails', () => {
  it('keeps the stable code and extensions of an AppError', () => {
    const problem = toProblemDetails(
      new AppError(HttpStatus.CONFLICT, 'version_conflict', 'Stale version', { currentVersion: 3 }),
      'req-1',
      '/v1/companies/current',
    );

    expect(problem).toMatchObject({
      status: 409,
      code: 'version_conflict',
      type: 'urn:nechtr:error:version_conflict',
      detail: 'Stale version',
      currentVersion: 3,
      requestId: 'req-1',
      instance: '/v1/companies/current',
    });
  });

  it('maps framework HTTP errors to generic codes', () => {
    expect(toProblemDetails(new NotFoundException()).code).toBe('not_found');
  });

  it('hides internal errors', () => {
    const problem = toProblemDetails(new Error('db password is hunter2'));

    expect(problem.status).toBe(500);
    expect(problem.code).toBe('internal_error');
    expect(problem.detail).not.toContain('hunter2');
  });
});
