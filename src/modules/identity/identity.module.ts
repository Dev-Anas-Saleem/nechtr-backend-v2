import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { PermissionsGuard } from '../authz/permissions.guard.js';
import { AuthGuard } from './auth.guard.js';
import { IdentityService } from './identity.service.js';
import { MeController } from './me.controller.js';
import { DevTokenVerifier, FirebaseTokenVerifier, TokenVerifier } from './token-verifier.js';

/**
 * Sign-in (Firebase), user records and the global guards. Guard order matters: AuthGuard
 * establishes who the caller is, then PermissionsGuard checks what they may do.
 */
@Module({
  controllers: [MeController],
  providers: [
    IdentityService,
    {
      provide: TokenVerifier,
      inject: [APP_ENV],
      useFactory: (env: Env) =>
        env.AUTH_MODE === 'dev' ? new DevTokenVerifier() : new FirebaseTokenVerifier(env),
    },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
  exports: [IdentityService],
})
export class IdentityModule {}
