/**
 * Role-based access control, defined in one place.
 *
 * Company roles apply inside one contractor company. Platform roles belong to Nechtr staff and
 * unlock /v1/admin routes. Feature modules add permissions here as they land.
 */
export const COMPANY_ROLES = [
  'owner',
  'admin',
  'designer',
  'sales',
  'viewer',
  'installer',
] as const;
export type CompanyRole = (typeof COMPANY_ROLES)[number];

export const PLATFORM_ROLES = ['super_admin', 'support', 'catalog_editor'] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PERMISSIONS = [
  'company.read',
  'company.settings.edit',
  'company.members.read',
  'company.members.manage',
  'company.billing.manage',
  'customer.read',
  'customer.edit',
  'customer.delete',
  'lead.read',
  'lead.edit',
  'lead.delete',
  'schedule.read',
  'schedule.edit',
  'project.read',
  'project.edit',
  'project.delete',
  'render.request',
  'video.request',
  'bom.read',
  'bom.edit',
  'document.read',
  'document.create',
  'document.send',
  'proposal.read',
  'proposal.edit',
  'proposal.send',
  'survey.read',
  'survey.edit',
  'plan.read',
  'plan.edit',
  'invoice.read',
  'invoice.edit',
  'invoice.send',
  'payment.record',
  'order.read',
  'order.edit',
  'order.place',
  'install.read',
  'install.work',
  'install.manage',
  'asset.read',
  'asset.edit',
  'warranty.manage',
  'agreement.read',
  'agreement.edit',
  'service.read',
  'service.work',
  'service.manage',
  'control.read',
  'control.operate',
  'control.manage',
  'job.read',
  'audit.read',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/**
 * Install crews: the job, the property, the site survey and lighting plan (where the wire goes),
 * the team calendar and how to reach the client, but no prices or sales leads. They work their
 * install jobs (checklists, photos, materials, as-built changes, aiming, punch list and the
 * client's sign-off) and the service visits they are booked on, and keep the asset register up
 * to date. They link the client's smart controller at the install, set its schedules and test it. Service agreements carry prices, so they don't see those. Not part of the viewer-to-owner chain below, because viewers can read BOMs
 * (which carry prices).
 */
const INSTALLER: Permission[] = [
  'company.read',
  'customer.read',
  'project.read',
  'survey.read',
  'plan.read',
  'schedule.read',
  'install.read',
  'install.work',
  'asset.read',
  'asset.edit',
  'service.read',
  'service.work',
  'control.read',
  'control.operate',
  'control.manage',
  'job.read',
];
const VIEWER: Permission[] = [
  'company.read',
  'customer.read',
  'lead.read',
  'schedule.read',
  'project.read',
  'bom.read',
  'document.read',
  'proposal.read',
  'survey.read',
  'plan.read',
  'invoice.read',
  'order.read',
  'install.read',
  'asset.read',
  'agreement.read',
  'service.read',
  'control.read',
  'job.read',
];
const SALES: Permission[] = [
  ...VIEWER,
  'customer.edit',
  'lead.edit',
  'schedule.edit',
  'render.request',
  'video.request',
  'bom.edit',
  'document.create',
  'document.send',
  'proposal.edit',
  'proposal.send',
  'survey.edit',
  'plan.edit',
  'invoice.edit',
  'invoice.send',
  'order.edit',
  'install.work',
  'asset.edit',
  'agreement.edit',
  'service.work',
  'service.manage',
  'control.operate',
];
const DESIGNER: Permission[] = [
  ...SALES,
  'project.edit',
  'install.manage',
  'warranty.manage',
  'control.manage',
];
const ADMIN: Permission[] = [
  ...DESIGNER,
  'company.settings.edit',
  'company.members.read',
  'company.members.manage',
  'customer.delete',
  'lead.delete',
  'project.delete',
  'order.place',
  'payment.record',
  'audit.read',
];
const OWNER: Permission[] = [...ADMIN, 'company.billing.manage'];

export const ROLE_PERMISSIONS: Readonly<Record<CompanyRole, ReadonlySet<Permission>>> = {
  owner: new Set(OWNER),
  admin: new Set(ADMIN),
  designer: new Set(DESIGNER),
  sales: new Set(SALES),
  viewer: new Set(VIEWER),
  installer: new Set(INSTALLER),
};

export function roleHasPermissions(role: CompanyRole, required: readonly Permission[]): boolean {
  const granted = ROLE_PERMISSIONS[role];

  return required.every((permission) => granted.has(permission));
}

export function isCompanyRole(value: unknown): value is CompanyRole {
  return typeof value === 'string' && (COMPANY_ROLES as readonly string[]).includes(value);
}

export function isPlatformRole(value: unknown): value is PlatformRole {
  return typeof value === 'string' && (PLATFORM_ROLES as readonly string[]).includes(value);
}
