import { Inject, Injectable, Logger } from '@nestjs/common';
import { applicationDefault, cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

import { AppError } from '../../common/errors/app-error.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

export interface VerifiedToken {
  uid: string;
  email: string | null;
  name: string | null;
}

/** Turns a bearer token into a verified identity. */
export abstract class TokenVerifier {
  abstract verify(token: string): Promise<VerifiedToken>;
}

/** Verifies Firebase ID tokens (signature, audience, expiry and revocation). */
@Injectable()
export class FirebaseTokenVerifier extends TokenVerifier {
  private readonly logger = new Logger(FirebaseTokenVerifier.name);

  private readonly app: App;

  constructor(@Inject(APP_ENV) env: Env) {
    super();
    const existing = getApps().find((app) => app.name === 'nechtr');

    this.app =
      existing ??
      initializeApp(
        {
          projectId: env.FIREBASE_PROJECT_ID,
          credential: env.FIREBASE_SERVICE_ACCOUNT_JSON
            ? cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as Record<string, string>)
            : applicationDefault(),
        },
        'nechtr',
      );
  }

  async verify(token: string): Promise<VerifiedToken> {
    try {
      const decoded = await getAuth(this.app).verifyIdToken(token, true);

      return {
        uid: decoded.uid,
        email: decoded.email ?? null,
        name: (decoded['name'] as string | undefined) ?? null,
      };
    } catch (error) {
      this.logger.debug({ err: error }, 'Firebase token rejected');
      throw AppError.unauthorized('invalid_token', 'The sign-in token is invalid or expired');
    }
  }
}

/**
 * Local development and tests only (refused in production by env validation).
 * Accepts `dev:<uid>` or `dev:<uid>:<email>`.
 */
@Injectable()
export class DevTokenVerifier extends TokenVerifier {
  verify(token: string): Promise<VerifiedToken> {
    const [prefix, uid, email] = token.split(':');

    if (prefix !== 'dev' || !uid) {
      return Promise.reject(
        AppError.unauthorized('invalid_token', 'Dev tokens look like dev:<uid>[:<email>]'),
      );
    }

    return Promise.resolve({ uid, email: email ?? null, name: null });
  }
}
