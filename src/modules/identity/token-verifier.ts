import { Inject, Injectable, Logger } from '@nestjs/common';
import type { App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

import { AppError } from '../../common/errors/app-error.js';
import { getFirebaseApp } from '../../common/firebase.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

export interface VerifiedToken {
  uid: string;
  email: string | null;
  /** Whether the person proved they own the email (always true for Google and Apple). */
  emailVerified: boolean;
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
    this.app = getFirebaseApp(env);
  }

  async verify(token: string): Promise<VerifiedToken> {
    try {
      const decoded = await getAuth(this.app).verifyIdToken(token, true);

      return {
        uid: decoded.uid,
        email: decoded.email ?? null,
        emailVerified: decoded.email_verified ?? false,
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
 * Accepts `dev:<uid>`, `dev:<uid>:<email>` or `dev:<uid>:<email>:unverified`.
 */
@Injectable()
export class DevTokenVerifier extends TokenVerifier {
  verify(token: string): Promise<VerifiedToken> {
    const [prefix, uid, email, flag] = token.split(':');

    if (prefix !== 'dev' || !uid) {
      return Promise.reject(
        AppError.unauthorized('invalid_token', 'Dev tokens look like dev:<uid>[:<email>]'),
      );
    }

    return Promise.resolve({
      uid,
      email: email ?? null,
      emailVerified: Boolean(email) && flag !== 'unverified',
      name: null,
    });
  }
}
