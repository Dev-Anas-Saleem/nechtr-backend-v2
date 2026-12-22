import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { InvitationsController } from './invitations.controller.js';
import { InvitesController } from './invites.controller.js';
import { InvitesService } from './invites.service.js';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';

/**
 * Who works at a company: inviting people by email, accepting or declining an invite, changing
 * roles, removing people and leaving. Apart from CompaniesModule because it needs plan seats
 * (billing) and email (notifications), which both build on companies.
 */
@Module({
  imports: [AuditModule, BillingModule, CompaniesModule, JobsModule, NotificationsModule],
  controllers: [InvitesController, InvitationsController, MembersController],
  providers: [InvitesService, MembersService],
  exports: [MembersService],
})
export class TeamModule {}
