import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { COMPANY_HEADER, IS_PUBLIC } from '../authz/decorators.js';
import { IdentityService } from './identity.service.js';
import { TokenVerifier } from './token-verifier.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AuthenticatedRequest extends Request {
  /** Copied here for request logging. */
  auth?: { userId: string; companyId?: string };
}

/**
 * Global guard. Verifies the bearer token, resolves the Nechtr user and, when X-Company-Id is
 * sent, checks an active membership and loads the role. The company is never read from the body.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: TokenVerifier,
    private readonly identity: IdentityService,
    private readonly context: RequestContext,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) {
      return true;
    }

    const req = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = req.headers.authorization ?? '';
    const [scheme, token] = header.split(' ');

    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw AppError.unauthorized('missing_token', 'Send a Firebase ID token as a Bearer token');
    }

    const verified = await this.verifier.verify(token);
    const user = await this.identity.resolveUser(verified);

    this.context.setActor({
      userId: user.id,
      firebaseUid: user.firebaseUid,
      email: user.email,
      verifiedEmail: verified.emailVerified ? (verified.email?.toLowerCase() ?? null) : null,
      platformRole: user.platformRole,
    });
    req.auth = { userId: user.id };

    const companyId = req.headers[COMPANY_HEADER];

    if (typeof companyId === 'string' && companyId.length > 0) {
      if (!UUID.test(companyId)) {
        throw AppError.badRequest('invalid_company_id', 'X-Company-Id must be a UUID');
      }

      const membership = await this.identity.findActiveRole(user.id, companyId);

      if (!membership) {
        throw AppError.forbidden('not_a_member', 'You are not an active member of this company');
      }

      if (membership.closed) {
        throw AppError.forbidden(
          'company_closed',
          'This company was closed by its owner. Contact Nechtr support to restore it.',
        );
      }

      if (membership.suspended) {
        throw AppError.forbidden(
          'company_suspended',
          'This company is suspended. Contact Nechtr support.',
        );
      }

      this.context.setTenant({ companyId, role: membership.role });
      req.auth.companyId = companyId;
    }

    return true;
  }
}
