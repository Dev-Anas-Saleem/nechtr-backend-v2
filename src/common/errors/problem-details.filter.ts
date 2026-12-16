import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { AppError } from './app-error.js';

const CODE_BY_STATUS: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  409: 'conflict',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  422: 'validation_failed',
  429: 'rate_limited',
};

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  instance?: string;
  requestId?: string;
  [extension: string]: unknown;
}

export function toProblemDetails(
  exception: unknown,
  requestId?: string,
  path?: string,
): ProblemDetails {
  let status = HttpStatus.INTERNAL_SERVER_ERROR;
  let code = 'internal_error';
  let detail: string | undefined = 'An unexpected error occurred';
  let extensions: Record<string, unknown> = {};

  if (exception instanceof AppError) {
    status = exception.getStatus();
    code = exception.code;
    detail = exception.message;
    extensions = exception.extensions;
  } else if (exception instanceof HttpException) {
    status = exception.getStatus();
    code = CODE_BY_STATUS[status] ?? (status >= 500 ? 'internal_error' : 'http_error');
    detail = exception.message;
  }

  return {
    type: `urn:nechtr:error:${code}`,
    title: HttpStatus[status]?.toString().replaceAll('_', ' ').toLowerCase() ?? 'error',
    status,
    code,
    detail,
    instance: path,
    requestId,
    ...extensions,
  };
}

/** Renders every error as RFC 9457 problem details with a stable `code`. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger(ProblemDetailsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();
    const problem = toProblemDetails(exception, req.id, req.originalUrl);

    if (problem.status >= 500) {
      this.logger.error({ err: exception, requestId: req.id }, 'Unhandled error');
    }

    res.status(problem.status).type('application/problem+json').json(problem);
  }
}
