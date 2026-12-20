import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CustomersModule } from '../customers/customers.module.js';
import { JobsModule } from '../jobs/jobs.module.js';
import { LeadsModule } from '../leads/leads.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ProjectsModule } from '../projects/projects.module.js';
import { AppointmentClients } from './appointment-clients.js';
import { AppointmentReminderScanner, AppointmentRemindHandler } from './appointment-reminders.js';
import { AppointmentsController } from './appointments.controller.js';
import { AppointmentsService } from './appointments.service.js';
import { CalendarFeedsController, PublicCalendarController } from './calendar-feeds.controller.js';
import { CalendarFeedsService } from './calendar-feeds.service.js';
import { LeadAppointmentsMover } from './lead-converted.subscriber.js';

/**
 * The team calendar: appointments of every kind (consultations and night demos now, install days
 * and service visits later), conflict checks, client confirmations and reminders, and calendar
 * feeds for Google, Outlook and Apple calendars.
 */
@Module({
  imports: [
    AuditModule,
    CompaniesModule,
    CustomersModule,
    JobsModule,
    LeadsModule,
    NotificationsModule,
    ProjectsModule,
  ],
  controllers: [AppointmentsController, CalendarFeedsController, PublicCalendarController],
  providers: [AppointmentsService, AppointmentClients, CalendarFeedsService],
  exports: [AppointmentsService, AppointmentClients],
})
export class SchedulingModule {}

/** Scheduling, worker side: client reminders and moving a converted lead's appointments. */
@Module({
  imports: [SchedulingModule],
  providers: [AppointmentReminderScanner, AppointmentRemindHandler, LeadAppointmentsMover],
  exports: [AppointmentReminderScanner],
})
export class SchedulingWorkerModule {}
