import { applyDecorators, SetMetadata } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import type { Permission, PlatformRole } from './permissions.js';

export const IS_PUBLIC = 'nechtr:isPublic';
export const REQUIRED_PERMISSIONS = 'nechtr:requiredPermissions';
export const REQUIRED_PLATFORM_ROLES = 'nechtr:requiredPlatformRoles';

export const COMPANY_HEADER = 'x-company-id';

/** No authentication (health checks, provider webhooks verified by signature). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Requires a company context (X-Company-Id) and a company role holding every listed permission. */
export const RequirePermissions = (...permissions: Permission[]) =>
  applyDecorators(
    SetMetadata(REQUIRED_PERMISSIONS, permissions),
    ApiBearerAuth(),
    ApiHeader({
      name: 'X-Company-Id',
      required: true,
      description: 'The company this request acts for. The caller must be an active member.',
    }),
    ApiUnauthorizedResponse({ description: 'Missing or invalid token' }),
    ApiForbiddenResponse({ description: 'Not a member, or the role lacks a permission' }),
  );

/** Requires one of the listed Nechtr platform (staff) roles. Used by /v1/admin routes. */
export const RequirePlatformRoles = (...roles: PlatformRole[]) =>
  applyDecorators(
    SetMetadata(REQUIRED_PLATFORM_ROLES, roles),
    ApiBearerAuth(),
    ApiForbiddenResponse({ description: 'Not Nechtr staff with the required role' }),
  );

/** Authenticated, no company needed (e.g. GET /v1/me, POST /v1/companies). */
export const Authenticated = () =>
  applyDecorators(
    ApiBearerAuth(),
    ApiUnauthorizedResponse({ description: 'Missing or invalid token' }),
  );
