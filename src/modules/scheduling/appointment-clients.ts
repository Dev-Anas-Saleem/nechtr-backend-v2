import { Injectable } from '@nestjs/common';

import type { Tx } from '../../database/database.service.js';
import type { appointments } from '../../database/schema/index.js';
import { toE164 } from '../client-links/compose-message.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { formatAddress } from '../customers/properties.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { MessagesService } from '../notifications/messages.service.js';
import type { AppointmentClientDto } from './appointments.dto.js';
import {
  composeAppointmentMessage,
  type AppointmentNoticeKind,
} from './compose-appointment-message.js';

export type AppointmentRow = typeof appointments.$inferSelect;

/** Who an appointment is with and where, as clients and calendars show it. */
export interface AppointmentParty {
  client: AppointmentClientDto | null;
  /** The appointment's own location, else the property's or the lead's address. */
  where: string | null;
}

export type NoticeResult =
  { queued: true; channel: 'email' | 'sms'; messageId: string } | { queued: false; reason: string };

/**
 * The homeowner side of appointments: who it is with (the property's client, or the lead before
 * there is one), and the texts and emails telling them it is booked, moved, cancelled or near.
 */
@Injectable()
export class AppointmentClients {
  constructor(
    private readonly customers: CustomersService,
    private readonly leads: LeadsService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly messages: MessagesService,
  ) {}

  /** The client and place of each appointment, by appointment id. */
  async resolveInTx(tx: Tx, rows: AppointmentRow[]): Promise<Map<string, AppointmentParty>> {
    const propertyIds = rows.map((row) => row.propertyId).filter((id) => id !== null);
    const leadIds = rows.map((row) => row.leadId).filter((id) => id !== null);
    // One transaction runs one query at a time.
    const clients = await this.customers.clientSummaries(tx, propertyIds);
    const leads = await this.leads.namesInTx(tx, leadIds);
    const parties = new Map<string, AppointmentParty>();

    for (const row of rows) {
      const summary = row.propertyId ? clients.get(row.propertyId) : undefined;
      const lead = row.leadId ? leads.get(row.leadId) : undefined;

      if (summary) {
        parties.set(row.id, {
          client: {
            name: summary.name,
            email: summary.email,
            phone: summary.phone,
            preferredChannel: summary.preferredChannel,
            customerId: summary.customerId,
          },
          where: row.location ?? summary.formattedAddress,
        });
      } else if (lead) {
        parties.set(row.id, {
          client: {
            name: lead.name,
            email: lead.email,
            phone: lead.phone,
            preferredChannel: lead.preferredChannel,
            customerId: lead.customerId,
          },
          where: row.location ?? formatAddress(lead),
        });
      } else {
        parties.set(row.id, { client: null, where: row.location });
      }
    }

    return parties;
  }

  /**
   * Queues the text or email about an appointment, in the caller's transaction. Nothing is sent
   * when the client can't be reached; the result says why.
   */
  async notifyInTx(
    tx: Tx,
    row: AppointmentRow,
    kind: AppointmentNoticeKind,
  ): Promise<NoticeResult> {
    const party = (await this.resolveInTx(tx, [row])).get(row.id)!;
    const client = party.client;

    if (!client) {
      return { queued: false, reason: 'no_client' };
    }

    const target = chooseChannel(client);

    if (!target) {
      return { queued: false, reason: 'no_contact' };
    }

    const company = await this.companies.getCurrent();
    const settings = await this.settings.getInTx(tx);
    const words = composeAppointmentMessage({
      kind,
      channel: target.channel,
      type: row.type,
      companyName: company.name,
      clientName: client.name,
      startsAt: row.startsAt,
      timezone: settings.timezone,
      where: party.where,
      contactPhone: settings.contactPhone,
    });
    const { message } = await this.messages.queueInTx(tx, {
      channel: target.channel,
      recipient: target.recipient,
      subject: words.subject,
      body: words.text,
      html: words.html,
      customerId: client.customerId,
      projectId: row.projectId,
      fromName: company.name,
      replyTo: settings.contactEmail,
    });

    return { queued: true, channel: target.channel, messageId: message.id };
  }
}

/**
 * Email when they prefer it; otherwise a text when there is a phone number that can take one,
 * since a text gets read before the visit; otherwise email.
 */
export function chooseChannel(
  client: Pick<AppointmentClientDto, 'email' | 'phone' | 'preferredChannel'>,
): { channel: 'email' | 'sms'; recipient: string } | null {
  const phone = client.phone ? toE164(client.phone) : null;

  if (client.preferredChannel === 'email' && client.email) {
    return { channel: 'email', recipient: client.email };
  }

  if (phone) {
    return { channel: 'sms', recipient: phone };
  }

  return client.email ? { channel: 'email', recipient: client.email } : null;
}
