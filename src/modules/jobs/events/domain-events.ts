import { DiscoveryService } from '@nestjs/core';

import type { JobContext } from '../job-handler.js';

/**
 * Domain events: how one module tells the others that something happened ("a project moved to
 * won", "the client opened the proposal") without anyone reading another module's tables.
 *
 * Add an event type here with its data shape, publish it with `DomainEventsService.publish(tx,
 * ...)` in the transaction that made the change, and react to it with `@OnDomainEvent(...)`.
 */
export interface DomainEventMap {
  /** Someone accepted a team invite. */
  'member.joined': {
    userId: string;
    name: string;
    role: string;
    /** Who sent the invite, to tell them. */
    invitedBy: string | null;
  };
  'customer.created': { customerId: string; name: string };
  'project.stage_changed': { projectId: string; from: string; to: string };
  'document.ready': { documentId: string; kind: string; sha256: string };
  'document.sent': {
    documentId: string;
    linkId: string;
    channel: string;
    customerId: string | null;
  };
  /** A proposal went to the client for the first time (frozen, PDF on its way). */
  'proposal.sent': {
    proposalId: string;
    number: number;
    title: string;
    customerId: string | null;
  };
  /** The client chose an option and signed. Moves the project to won. */
  'proposal.signed': {
    proposalId: string;
    number: number;
    title: string;
    optionName: string;
    totalCents: number;
    depositCents: number;
    currency: string;
    signerName: string;
    customerName: string | null;
    /** Who sent it, to tell them. */
    sentBy: string | null;
  };
  'proposal.declined': {
    proposalId: string;
    number: number;
    title: string;
    reason: string | null;
    customerName: string | null;
    sentBy: string | null;
  };
  /** The contractor marked the site visit done. */
  'site_survey.completed': { surveyId: string; projectId: string };
  /** A new lead, typed in by the team or sent from a website form. */
  'lead.created': {
    leadId: string;
    name: string;
    sourceName: string | null;
    /** True when it came from a public form, so the owner is told. */
    viaForm: boolean;
    ownerId: string | null;
  };
  /** A lead became a client: the customer, property and project it made. */
  'lead.converted': {
    leadId: string;
    customerId: string;
    propertyId: string | null;
    projectId: string | null;
  };
  'appointment.scheduled': {
    appointmentId: string;
    type: string;
    startsAt: string;
    endsAt: string;
    assigneeIds: string[];
    leadId: string | null;
  };
  'appointment.rescheduled': {
    appointmentId: string;
    type: string;
    startsAt: string;
    endsAt: string;
    previousStartsAt: string;
  };
  'appointment.cancelled': { appointmentId: string; type: string; reason: string | null };
  /** Marked done (or the client wasn't there: outcome no_show). */
  'appointment.completed': {
    appointmentId: string;
    type: string;
    outcome: 'completed' | 'no_show';
    leadId: string | null;
  };
  /** An invoice was numbered and frozen; the client can pay it. */
  'invoice.issued': {
    invoiceId: string;
    number: number;
    kind: string;
    totalCents: number;
    currency: string;
    customerId: string | null;
  };
  /** Money came in on an invoice: online (Stripe) or recorded by the office. */
  'payment.received': {
    paymentId: string;
    invoiceId: string;
    number: number;
    amountCents: number;
    currency: string;
    method: string;
    online: boolean;
    customerName: string | null;
    /** Who issued the invoice, to tell them. */
    issuedBy: string | null;
  };
  /** An invoice is paid in full. */
  'invoice.paid': {
    invoiceId: string;
    number: number;
    kind: string;
    totalCents: number;
    currency: string;
    customerName: string | null;
    issuedBy: string | null;
  };
  /** A supplier order was placed (emailed, or marked sent). Moves the project to ordered. */
  'order.placed': {
    orderId: string;
    number: number;
    supplierId: string;
    supplierName: string;
    subtotalCents: number;
    currency: string;
  };
  /** Everything on a supplier order has arrived. */
  'order.delivered': {
    orderId: string;
    number: number;
    supplierName: string;
    /** Who placed it, to tell them. */
    sentBy: string | null;
  };
  /** The crew finished installing. Moves the project to installed. */
  'install.completed': {
    installJobId: string;
    title: string;
    asBuiltChanges: number;
    completedBy: string | null;
  };
  /** The client signed off the walkthrough; the handover pack is on its way. */
  'handover.completed': {
    handoverId: string;
    installJobId: string;
    signerName: string;
    openPunchItems: number;
    documentId: string;
    completedBy: string;
  };
  /** A client signed up to a service plan for a property. Moves the project to in_service. */
  'service_agreement.started': {
    agreementId: string;
    planName: string;
    propertyId: string;
    priceCents: number;
    currency: string;
    invoiceId: string | null;
  };
  /** A term ended and the next began (the invoice for it is drafted). */
  'service_agreement.renewed': {
    agreementId: string;
    planName: string;
    term: number;
    termEndsOn: string;
    invoiceId: string | null;
    clientName: string | null;
    /** Who sold the plan, to tell them. */
    soldBy: string | null;
  };
  /** Cancelled, or expired at the end of a term that does not renew. */
  'service_agreement.ended': {
    agreementId: string;
    planName: string;
    status: 'cancelled' | 'expired';
    reason: string | null;
    clientName: string | null;
    soldBy: string | null;
  };
  /** A term ends soon: renew it, or talk to the client. */
  'service_agreement.renewal_due': {
    agreementId: string;
    planName: string;
    termEndsOn: string;
    autoRenew: boolean;
    clientName: string | null;
    soldBy: string | null;
  };
  /** An agreement's maintenance visit comes due; the visit is open and waits to be booked. */
  'service_visit.due': {
    visitId: string;
    agreementId: string;
    dueOn: string;
    clientName: string | null;
    soldBy: string | null;
  };
  /** A service visit is done; its report is on its way. */
  'service_visit.completed': {
    visitId: string;
    kind: string;
    agreementId: string | null;
    documentId: string;
    nextVisitDueOn: string | null;
    completedBy: string;
  };
  /** Warranties at a property without a service plan end soon: a reason to call the client. */
  'warranty.ending': {
    propertyId: string;
    endsOn: string;
    assets: number;
    clientName: string | null;
  };
  /** A client's smart controller stopped answering: the lights may not come on tonight. */
  'controller.offline': {
    controllerId: string;
    name: string;
    propertyId: string;
    clientName: string | null;
    offlineSince: string;
    /** Who linked it, to tell them. */
    linkedBy: string | null;
  };
  /** A controller that was offline answers again. */
  'controller.online': {
    controllerId: string;
    name: string;
    propertyId: string;
    clientName: string | null;
    offlineSince: string;
    linkedBy: string | null;
  };
  /** Someone reported an AI render or video; Nechtr support reviews it. */
  'content_report.created': {
    reportId: string;
    reason: string;
    targetType: 'render' | 'video';
    targetId: string;
  };
  /** Nechtr support reviewed a report. */
  'content_report.resolved': {
    reportId: string;
    outcome: 'removed' | 'kept';
    targetType: 'render' | 'video';
    targetId: string;
    /** Who reported it, to tell them. */
    reportedBy: string | null;
  };
  /** A homeowner opened a link for the first time. */
  'client_link.viewed': {
    linkId: string;
    documentId: string | null;
    title: string;
    customerName: string | null;
    /** Who sent the link, to tell them. */
    sentBy: string | null;
  };
}

export type DomainEventType = keyof DomainEventMap;

export const DOMAIN_EVENT_TOPIC = 'domain.event';

/** One event as stored in the outbox and handed to subscribers. */
export interface DomainEvent<T extends DomainEventType = DomainEventType> {
  id: string;
  type: T;
  companyId: string;
  /** The user whose request caused it; null for worker and system changes. */
  actorUserId: string | null;
  /** The project it concerns, when there is one (for timelines and notifications). */
  projectId: string | null;
  occurredAt: string;
  data: DomainEventMap[T];
}

/**
 * Reacts to events. Delivered at least once by the worker as an `event.deliver` job, with its
 * retries and deadline, so make `handle` safe to run twice.
 */
export interface DomainEventSubscriber<T extends DomainEventType = DomainEventType> {
  handle(event: DomainEvent<T>, ctx: JobContext): Promise<Record<string, unknown> | void>;
}

/**
 * Marks a worker provider as a subscriber: `@OnDomainEvent('project.stage_changed')`. Its class
 * name identifies it in delivery jobs, so keep class names unique and stable.
 */
export const OnDomainEvent = DiscoveryService.createDecorator<DomainEventType[]>();

export interface EventDeliveryPayload {
  event: DomainEvent;
  subscriber: string;
}
