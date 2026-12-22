import { Inject, Injectable } from '@nestjs/common';
import { FirebaseAuthError, getAuth } from 'firebase-admin/auth';

import { getFirebaseApp } from '../../common/firebase.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';

/** The accounts people sign in with, kept by the sign-in provider rather than by Nechtr. */
export abstract class SignInAccounts {
  /** Deletes one for good. Deleting one that is already gone succeeds, so it can be retried. */
  abstract delete(uid: string): Promise<void>;
}

/** Firebase Auth. Deleting a user also ends their sessions on every device. */
@Injectable()
export class FirebaseSignInAccounts extends SignInAccounts {
  constructor(@Inject(APP_ENV) private readonly env: Env) {
    super();
  }

  async delete(uid: string): Promise<void> {
    try {
      await getAuth(getFirebaseApp(this.env)).deleteUser(uid);
    } catch (error) {
      if (!(error instanceof FirebaseAuthError && error.code === 'auth/user-not-found')) {
        throw error;
      }
    }
  }
}

/** Development and tests: `dev:` tokens have no account behind them. */
@Injectable()
export class DevSignInAccounts extends SignInAccounts {
  delete(): Promise<void> {
    return Promise.resolve();
  }
}
