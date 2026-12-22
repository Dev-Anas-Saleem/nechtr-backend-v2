import { HttpStatus, Injectable } from '@nestjs/common';
import { ClsService, type ClsStore } from 'nestjs-cls';

import type { CompanyRole, PlatformRole } from '../modules/authz/permissions.js';
import { AppError } from './errors/app-error.js';

export interface Actor {
  userId: string;
  firebaseUid: string;
  email: string | null;
  /** The sign-in's email, lower case, only when Firebase says it is verified. */
  verifiedEmail: string | null;
  platformRole: PlatformRole | null;
}

export interface TenantContext {
  companyId: string;
  /** The caller's role. Null when the worker acts for a company with no user behind it. */
  role: CompanyRole | null;
}

export interface RequestStore extends ClsStore {
  actor?: Actor;
  tenant?: TenantContext;
}

/**
 * Who is making the current call and for which company. Set by the auth guard for HTTP requests
 * and by the job runner for worker jobs. Backed by AsyncLocalStorage, so it follows async calls.
 */
@Injectable()
export class RequestContext {
  constructor(private readonly cls: ClsService<RequestStore>) {}

  get requestId(): string | undefined {
    return this.cls.isActive() ? this.cls.getId() : undefined;
  }

  get actor(): Actor | undefined {
    return this.cls.isActive() ? this.cls.get('actor') : undefined;
  }

  get tenant(): TenantContext | undefined {
    return this.cls.isActive() ? this.cls.get('tenant') : undefined;
  }

  setActor(actor: Actor): void {
    this.cls.set('actor', actor);
  }

  setTenant(tenant: TenantContext | undefined): void {
    this.cls.set('tenant', tenant);
  }

  requireActor(): Actor {
    const actor = this.actor;

    if (!actor) {
      throw AppError.unauthorized();
    }

    return actor;
  }

  /** The current company. The company always comes from a verified membership, never the body. */
  requireTenant(): TenantContext {
    const tenant = this.tenant;

    if (!tenant) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'company_context_required',
        'Send the X-Company-Id header to choose which company this request is for',
      );
    }

    return tenant;
  }
}
