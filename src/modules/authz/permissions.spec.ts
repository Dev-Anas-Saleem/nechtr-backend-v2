import { COMPANY_ROLES, PERMISSIONS, ROLE_PERMISSIONS, roleHasPermissions } from './permissions.js';

describe('RBAC', () => {
  it('gives the owner every permission', () => {
    for (const permission of PERMISSIONS) {
      expect(ROLE_PERMISSIONS.owner.has(permission)).toBe(true);
    }
  });

  it('keeps roles strictly nested from viewer up to owner', () => {
    const ordered = ['viewer', 'sales', 'designer', 'admin', 'owner'] as const;

    for (let i = 1; i < ordered.length; i++) {
      const lower = ROLE_PERMISSIONS[ordered[i - 1]!];
      const higher = ROLE_PERMISSIONS[ordered[i]!];

      for (const permission of lower) {
        expect(higher.has(permission)).toBe(true);
      }

      expect(higher.size).toBeGreaterThan(lower.size);
    }

    expect(COMPANY_ROLES).toHaveLength(ordered.length + 1); // plus installer, outside the chain
  });

  it('lets only owners manage billing', () => {
    expect(roleHasPermissions('owner', ['company.billing.manage'])).toBe(true);
    expect(roleHasPermissions('admin', ['company.billing.manage'])).toBe(false);
  });

  it('lets viewers read but not edit', () => {
    expect(roleHasPermissions('viewer', ['project.read'])).toBe(true);
    expect(roleHasPermissions('viewer', ['project.read', 'project.edit'])).toBe(false);
  });

  it('lets installers see the job and the client but no prices', () => {
    expect(roleHasPermissions('installer', ['project.read', 'customer.read'])).toBe(true);
    expect(roleHasPermissions('installer', ['bom.read'])).toBe(false);
    expect(roleHasPermissions('installer', ['proposal.read'])).toBe(false);
    expect(roleHasPermissions('installer', ['project.edit'])).toBe(false);

    expect(roleHasPermissions('installer', ['order.read'])).toBe(false);

    // Everything they read a viewer reads too; working install jobs and service visits, and
    // keeping the asset register and setting up the client's smart controller, are their own.
    const crewWork = new Set([
      'install.work',
      'service.work',
      'asset.edit',
      'control.operate',
      'control.manage',
    ]);

    for (const permission of ROLE_PERMISSIONS.installer) {
      expect(ROLE_PERMISSIONS.viewer.has(permission) || crewWork.has(permission)).toBe(true);
    }
  });

  it('lets installers work install jobs but not plan them or place orders', () => {
    expect(roleHasPermissions('installer', ['install.read', 'install.work'])).toBe(true);
    expect(roleHasPermissions('installer', ['install.manage'])).toBe(false);
    expect(roleHasPermissions('viewer', ['install.read'])).toBe(true);
    expect(roleHasPermissions('viewer', ['install.work'])).toBe(false);
    expect(roleHasPermissions('designer', ['install.manage'])).toBe(true);
    expect(roleHasPermissions('sales', ['order.edit'])).toBe(true);
    expect(roleHasPermissions('designer', ['order.place'])).toBe(false);
    expect(roleHasPermissions('admin', ['order.place'])).toBe(true);
  });

  it('lets installers work service visits but not see what service plans cost', () => {
    expect(roleHasPermissions('installer', ['service.read', 'service.work', 'asset.edit'])).toBe(
      true,
    );
    expect(roleHasPermissions('installer', ['agreement.read'])).toBe(false);
    expect(roleHasPermissions('installer', ['service.manage'])).toBe(false);
    expect(roleHasPermissions('viewer', ['agreement.read', 'asset.read'])).toBe(true);
    expect(roleHasPermissions('sales', ['agreement.edit', 'service.manage'])).toBe(true);
    expect(roleHasPermissions('sales', ['warranty.manage'])).toBe(false);
    expect(roleHasPermissions('designer', ['warranty.manage'])).toBe(true);
  });

  it('lets installers link and set up controllers, sales switch them, viewers look', () => {
    expect(
      roleHasPermissions('installer', ['control.read', 'control.operate', 'control.manage']),
    ).toBe(true);
    expect(roleHasPermissions('viewer', ['control.read'])).toBe(true);
    expect(roleHasPermissions('viewer', ['control.operate'])).toBe(false);
    expect(roleHasPermissions('sales', ['control.operate'])).toBe(true);
    expect(roleHasPermissions('sales', ['control.manage'])).toBe(false);
    expect(roleHasPermissions('designer', ['control.manage'])).toBe(true);
  });

  it('lets sales request renders but not edit company settings', () => {
    expect(roleHasPermissions('sales', ['render.request'])).toBe(true);
    expect(roleHasPermissions('sales', ['company.settings.edit'])).toBe(false);
  });

  it('lets viewers read proposals, and sales write and send them', () => {
    expect(roleHasPermissions('viewer', ['proposal.read'])).toBe(true);
    expect(roleHasPermissions('viewer', ['proposal.edit'])).toBe(false);
    expect(roleHasPermissions('sales', ['proposal.edit', 'proposal.send'])).toBe(true);
  });

  it('lets sales bill clients, and only admins record payments by hand', () => {
    expect(roleHasPermissions('viewer', ['invoice.read'])).toBe(true);
    expect(roleHasPermissions('installer', ['invoice.read'])).toBe(false);
    expect(roleHasPermissions('sales', ['invoice.edit', 'invoice.send'])).toBe(true);
    expect(roleHasPermissions('designer', ['payment.record'])).toBe(false);
    expect(roleHasPermissions('admin', ['payment.record'])).toBe(true);
  });

  it('lets installers read the lighting plan, and sales draw it', () => {
    expect(roleHasPermissions('installer', ['plan.read'])).toBe(true);
    expect(roleHasPermissions('installer', ['plan.edit'])).toBe(false);
    expect(roleHasPermissions('viewer', ['plan.read'])).toBe(true);
    expect(roleHasPermissions('viewer', ['plan.edit'])).toBe(false);
    expect(roleHasPermissions('sales', ['plan.edit', 'survey.edit'])).toBe(true);
  });

  it('shows installers the calendar but not leads, and lets sales work both', () => {
    expect(roleHasPermissions('installer', ['schedule.read'])).toBe(true);
    expect(roleHasPermissions('installer', ['lead.read'])).toBe(false);
    expect(roleHasPermissions('installer', ['schedule.edit'])).toBe(false);
    expect(roleHasPermissions('viewer', ['lead.read', 'schedule.read'])).toBe(true);
    expect(roleHasPermissions('viewer', ['lead.edit'])).toBe(false);
    expect(roleHasPermissions('sales', ['lead.edit', 'schedule.edit'])).toBe(true);
    expect(roleHasPermissions('sales', ['lead.delete'])).toBe(false);
    expect(roleHasPermissions('admin', ['lead.delete'])).toBe(true);
  });

  it('lets installers read the site survey, and sales fill it in', () => {
    expect(roleHasPermissions('installer', ['survey.read'])).toBe(true);
    expect(roleHasPermissions('installer', ['survey.edit'])).toBe(false);
    expect(roleHasPermissions('viewer', ['survey.edit'])).toBe(false);
    expect(roleHasPermissions('sales', ['survey.read', 'survey.edit'])).toBe(true);
  });
});
