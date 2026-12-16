import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { IS_PUBLIC, REQUIRED_PERMISSIONS, REQUIRED_PLATFORM_ROLES } from './decorators.js';
import { roleHasPermissions, type Permission, type PlatformRole } from './permissions.js';

/** Enforces @RequirePermissions and @RequirePlatformRoles. Runs after the auth guard. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly context: RequestContext,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const targets = [ctx.getHandler(), ctx.getClass()];

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) {
      return true;
    }

    const platformRoles = this.reflector.getAllAndOverride<PlatformRole[] | undefined>(
      REQUIRED_PLATFORM_ROLES,
      targets,
    );

    if (platformRoles?.length) {
      const role = this.context.requireActor().platformRole;

      if (!role || !platformRoles.includes(role)) {
        throw AppError.forbidden('platform_role_required', 'This route is for Nechtr staff only');
      }
    }

    const permissions = this.reflector.getAllAndOverride<Permission[] | undefined>(
      REQUIRED_PERMISSIONS,
      targets,
    );

    if (permissions?.length) {
      const { role } = this.context.requireTenant();

      if (!role || !roleHasPermissions(role, permissions)) {
        throw AppError.forbidden(
          'permission_denied',
          `Your role (${role}) cannot do this. Needs: ${permissions.join(', ')}`,
        );
      }
    }

    return true;
  }
}
