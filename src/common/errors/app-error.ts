import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * An error with a stable, machine-readable code. Clients branch on `code`, never on the message.
 * Rendered as RFC 9457 problem details by ProblemDetailsFilter.
 */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    readonly code: string,
    message: string,
    readonly extensions: Record<string, unknown> = {},
  ) {
    super({ code, message, ...extensions }, status);
  }

  static notFound(entity: string): AppError {
    return new AppError(HttpStatus.NOT_FOUND, `${entity}_not_found`, `${entity} not found`);
  }

  static forbidden(
    code = 'forbidden',
    message = 'You do not have permission to do this',
  ): AppError {
    return new AppError(HttpStatus.FORBIDDEN, code, message);
  }

  static unauthorized(code = 'unauthenticated', message = 'Authentication required'): AppError {
    return new AppError(HttpStatus.UNAUTHORIZED, code, message);
  }

  static conflict(code: string, message: string, extensions?: Record<string, unknown>): AppError {
    return new AppError(HttpStatus.CONFLICT, code, message, extensions);
  }

  /** 409 for an update that carried a stale `version`. `current` is the record as it is now. */
  static versionConflict(entity: string, current: unknown): AppError {
    return new AppError(
      HttpStatus.CONFLICT,
      'version_conflict',
      `The ${entity} was changed by someone else. Reload it and try again.`,
      { current },
    );
  }

  static badRequest(code: string, message: string): AppError {
    return new AppError(HttpStatus.BAD_REQUEST, code, message);
  }
}
