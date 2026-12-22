import { HttpStatus } from '@nestjs/common';

import { AppError } from '../../common/errors/app-error.js';
import { CompanyCamError } from './api/companycam-api.js';

export function notConfigured(): AppError {
  return new AppError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'companycam_not_configured',
    'CompanyCam is not set up on this server',
  );
}

export function notConnected(): AppError {
  return AppError.conflict('companycam_not_connected', 'Connect a CompanyCam account first');
}

export function needsReconnect(): AppError {
  return AppError.conflict(
    'companycam_needs_reconnect',
    'CompanyCam no longer accepts the sign-in. Connect the account again.',
  );
}

/** A failed CompanyCam call in the API's terms. Other errors pass through unchanged. */
export function toAppError(error: unknown): unknown {
  if (!(error instanceof CompanyCamError)) {
    return error;
  }

  if (error.code === 'rate_limited') {
    return new AppError(
      HttpStatus.SERVICE_UNAVAILABLE,
      'companycam_busy',
      'CompanyCam is limiting requests. Try again in a minute.',
    );
  }

  return new AppError(
    HttpStatus.BAD_GATEWAY,
    'companycam_unavailable',
    'CompanyCam did not accept the request or is not answering. Try again later.',
  );
}
