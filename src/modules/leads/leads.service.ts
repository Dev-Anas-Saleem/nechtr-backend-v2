import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  and,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { decodeCursor, toPage } from '../../common/http/cursor.js';
import { newId } from '../../common/ids.js';
import { escapeLike } from '../../common/like.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { LEAD_STATUSES, leads, leadSources, type LeadStatus } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { roleHasPermissions } from '../authz/permissions.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { formatAddress, PropertiesService } from '../customers/properties.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import { cleanPageUrl } from './lead-form-page.js';
import { LeadSourcesService } from './lead-sources.service.js';
import type {
  ConvertLeadDto,
  CreateLeadDto,
  LeadContactDto,
  LeadDto,
  LeadPageDto,
  LeadPipelineDto,
  LeadQueryDto,
  PublicLeadFormDto,
  UpdateLeadDto,
} from './leads.dto.js';

export type LeadRow = typeof leads.$inferSelect;

/** Fields copied from create and update requests, and recorded in the audit log. */
const EDITABLE = [
  'name',
  'email',
  'phone',
  'preferredChannel',
  'addressLine1',
  'addressLine2',
  'city',
  'region',
  'postalCode',
  'country',
  'message',
  'notes',
  'sourceId',
  'ownerId',
] as const;

/** Fields that cannot be cleared: a null in a PATCH leaves them unchanged. */
const REQUIRED = new Set<string>(['name', 'country']);

/** A second post of the same form by the same person within this window is the same lead. */
const FORM_REPEAT_WINDOW_MS = 10 * 60 * 1000;

export interface ConvertedLead {
  lead: LeadDto;
  customerId: string;
  propertyId: string | null;
  projectId: string | null;
}

/**
 * Leads: people who might buy, from first contact until they become a client (converted) or
 * don't (lost). Booking an appointment for a lead marks it booked (see the scheduling module).
 */
@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly events: DomainEventsService,
    private readonly sources: LeadSourcesService,
    private readonly companies: CompaniesService,
    private readonly customers: CustomersService,
    private readonly properties: PropertiesService,
    private readonly projects: ProjectsService,
  ) {}

  async create(input: CreateLeadDto): Promise<LeadDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();
    const values = pickEditable(input);

    return this.db.tenant(async (tx) => {
      const source = values.sourceId ? await this.sources.requireInTx(tx, values.sourceId) : null;
      const ownerId =
        values.ownerId === undefined ? (source?.defaultOwnerId ?? actor.userId) : values.ownerId;

      if (ownerId) {
        await this.companies.requireActiveMembersInTx(tx, [ownerId]);
      }

      const [created] = await tx
        .insert(leads)
        .values({
          ...values,
          name: input.name,
          ownerId,
          id,
          companyId,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: leads.id })
        .returning();

      if (!created) {
        // A retried offline create: return what the first request made.
        return this.toDto(tx, await this.requireRow(tx, id, false, () => idTaken()));
      }

      await this.recordCreated(tx, created, source?.name ?? null, false);

      return this.toDto(tx, created);
    });
  }

  /**
   * A post from a public website form. The form key picks the company; nobody is signed in.
   * Spam caught by the hidden field and repeats of the same post are dropped quietly, so a bot
   * learns nothing.
   */
  async receiveFormPost(
    formKey: string,
    input: PublicLeadFormDto,
    meta: { ipAddress: string | null },
  ): Promise<{ thankYouUrl: string | null }> {
    const source = await this.sources.findByFormKey(formKey);

    this.context.setTenant({ companyId: source.companyId, role: null });

    if (input._gotcha) {
      this.logger.warn({ sourceId: source.id, ip: meta.ipAddress }, 'Lead form spam dropped');

      return { thankYouUrl: source.thankYouUrl };
    }

    const contact = pickContact(input);

    if (!contact.email && !contact.phone) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'contact_required',
        'Leave an email address or a phone number so we can reach you',
      );
    }

    await this.db.tenant(async (tx) => {
      const [repeat] = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.sourceId, source.id),
            eq(leads.name, contact.name),
            sql`${leads.email} IS NOT DISTINCT FROM ${contact.email ?? null}`,
            sql`${leads.phone} IS NOT DISTINCT FROM ${contact.phone ?? null}`,
            gt(leads.createdAt, new Date(Date.now() - FORM_REPEAT_WINDOW_MS)),
          ),
        )
        .limit(1);

      if (repeat) {
        return;
      }

      const [created] = await tx
        .insert(leads)
        .values({
          ...contact,
          pageUrl: cleanPageUrl(input.pageUrl),
          id: newId(),
          companyId: source.companyId,
          sourceId: source.id,
          ownerId: source.defaultOwnerId,
        })
        .returning();

      await this.recordCreated(tx, created!, source.name, true, meta.ipAddress);
    });

    return { thankYouUrl: source.thankYouUrl };
  }

  async list(query: LeadQueryDto): Promise<LeadPageDto> {
    const { companyId } = this.context.requireTenant();
    const filters: SQL[] = [eq(leads.companyId, companyId), isNull(leads.deletedAt)];

    if (query.status) {
      filters.push(eq(leads.status, query.status));
    }

    if (query.ownerId) {
      filters.push(eq(leads.ownerId, query.ownerId));
    }

    if (query.sourceId) {
      filters.push(eq(leads.sourceId, query.sourceId));
    }

    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;

      filters.push(
        or(
          ilike(leads.name, pattern),
          ilike(leads.email, pattern),
          ilike(leads.phone, pattern),
          ilike(leads.city, pattern),
        )!,
      );
    }

    if (query.cursor) {
      const { at, id } = decodeCursor(query.cursor);

      filters.push(or(lt(leads.createdAt, at), and(eq(leads.createdAt, at), lt(leads.id, id)))!);
    }

    return this.db.tenant(async (tx) => {
      const rows = await tx
        .select()
        .from(leads)
        .where(and(...filters))
        .orderBy(desc(leads.createdAt), desc(leads.id))
        .limit(query.limit + 1);
      const page = toPage(rows, query.limit, (row) => ({ at: row.createdAt, id: row.id }));
      const names = await this.sourceNames(tx, page.items);

      return {
        items: page.items.map((row) => toLeadDto(row, names)),
        nextCursor: page.nextCursor,
      };
    });
  }

  /** How many live leads are in each status. */
  async pipeline(): Promise<LeadPipelineDto> {
    const rows = await this.db.tenant((tx) =>
      tx
        .select({ status: leads.status, count: count() })
        .from(leads)
        .where(isNull(leads.deletedAt))
        .groupBy(leads.status),
    );
    const counts = Object.fromEntries(LEAD_STATUSES.map((status) => [status, 0])) as Record<
      LeadStatus,
      number
    >;

    for (const row of rows) {
      counts[row.status] = row.count;
    }

    return { counts };
  }

  async get(id: string): Promise<LeadDto> {
    return this.db.tenant(async (tx) => this.toDto(tx, await this.requireRow(tx, id)));
  }

  async update(id: string, input: UpdateLeadDto): Promise<LeadDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, true);

      if (before.version !== input.version) {
        throw AppError.versionConflict('lead', await this.toDto(tx, before));
      }

      if (before.status === 'converted' && input.status !== undefined) {
        throw AppError.conflict(
          'lead_converted',
          'This lead is already a client. Work on the client and project instead.',
        );
      }

      const changes = pickEditable(input);

      if (changes.sourceId) {
        await this.sources.requireInTx(tx, changes.sourceId);
      }

      if (changes.ownerId) {
        await this.companies.requireActiveMembersInTx(tx, [changes.ownerId]);
      }

      const status = input.status ?? before.status;
      const statusChanged = status !== before.status;
      const lostReason =
        status === 'lost' ? (input.lostReason ?? before.lostReason) : (input.lostReason ?? null);
      const [after] = await tx
        .update(leads)
        .set({
          ...changes,
          status,
          lostReason,
          ...(statusChanged && { statusChangedAt: new Date() }),
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${leads.version} + 1`,
        })
        .where(eq(leads.id, id))
        .returning();

      await this.audit.record(tx, {
        action: statusChanged ? 'lead.status_changed' : 'lead.updated',
        targetType: 'lead',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.toDto(tx, after!);
    });
  }

  /** Soft delete. Appointments booked for the lead keep it, so the calendar's history holds. */
  async remove(id: string): Promise<void> {
    const actor = this.context.requireActor();

    await this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, true);
      const now = new Date();

      await tx
        .update(leads)
        .set({
          deletedAt: now,
          updatedAt: now,
          updatedBy: actor.userId,
          version: sql`${leads.version} + 1`,
        })
        .where(eq(leads.id, id));
      await this.audit.record(tx, {
        action: 'lead.deleted',
        targetType: 'lead',
        targetId: id,
        before: pickAudited(before),
      });
    });
  }

  /**
   * Makes the lead a client in one step: the customer (or an existing one), a property at the
   * lead's address (or an existing one) and, unless asked not to, a project there.
   */
  async convert(id: string, input: ConvertLeadDto): Promise<ConvertedLead> {
    const actor = this.context.requireActor();
    const { role } = this.context.requireTenant();

    if (input.createProject && !(role && roleHasPermissions(role, ['project.edit']))) {
      throw AppError.forbidden(
        'forbidden',
        'Making the project needs project.edit. Convert without a project, or ask a designer.',
      );
    }

    return this.db.tenant(async (tx) => {
      const before = await this.requireRow(tx, id, true);

      if (before.status === 'converted') {
        throw AppError.conflict('lead_already_converted', 'This lead is already a client.', {
          customerId: before.customerId,
          propertyId: before.propertyId,
          projectId: before.projectId,
        });
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('lead', await this.toDto(tx, before));
      }

      const { customerId, propertyId } = await this.clientFor(tx, before, input);
      const project = input.createProject
        ? await this.projects.createInTx(tx, {
            name: input.projectName ?? `${before.name} lighting`,
            stage: input.stage ?? 'design',
            propertyId,
            notes: before.message,
          })
        : null;
      const now = new Date();
      const [after] = await tx
        .update(leads)
        .set({
          status: 'converted',
          statusChangedAt: now,
          lostReason: null,
          customerId,
          propertyId,
          projectId: project?.id ?? null,
          convertedAt: now,
          updatedAt: now,
          updatedBy: actor.userId,
          version: sql`${leads.version} + 1`,
        })
        .where(eq(leads.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'lead.converted',
        targetType: 'lead',
        targetId: id,
        projectId: project?.id ?? null,
        before: { status: before.status },
        after: { status: 'converted', customerId, propertyId, projectId: project?.id ?? null },
      });
      await this.events.publish(tx, {
        type: 'lead.converted',
        projectId: project?.id ?? null,
        data: { leadId: id, customerId, propertyId, projectId: project?.id ?? null },
      });

      return {
        lead: await this.toDto(tx, after!),
        customerId,
        propertyId,
        projectId: project?.id ?? null,
      };
    });
  }

  /** For scheduling: the live lead, inside the caller's transaction. */
  async requireInTx(tx: Tx, id: string): Promise<LeadRow> {
    return this.requireRow(tx, id);
  }

  /** For scheduling: an appointment was booked, so a new or contacted lead becomes booked. */
  async markBookedInTx(tx: Tx, id: string): Promise<void> {
    const [after] = await tx
      .update(leads)
      .set({
        status: 'booked',
        statusChangedAt: new Date(),
        updatedAt: new Date(),
        updatedBy: this.context.actor?.userId ?? null,
        version: sql`${leads.version} + 1`,
      })
      .where(and(eq(leads.id, id), inArray(leads.status, ['new', 'contacted'])))
      .returning();

    if (after) {
      await this.audit.record(tx, {
        action: 'lead.status_changed',
        targetType: 'lead',
        targetId: id,
        before: { status: 'new or contacted' },
        after: { status: 'booked' },
        metadata: { reason: 'appointment booked' },
      });
    }
  }

  /** For scheduling: lead names by id (deleted leads included), for calendar titles. */
  async namesInTx(tx: Tx, ids: string[]): Promise<Map<string, LeadRow>> {
    const unique = [...new Set(ids)];

    if (unique.length === 0) {
      return new Map();
    }

    const rows = await tx.select().from(leads).where(inArray(leads.id, unique));

    return new Map(rows.map((row) => [row.id, row]));
  }

  private async clientFor(
    tx: Tx,
    lead: LeadRow,
    input: ConvertLeadDto,
  ): Promise<{ customerId: string; propertyId: string | null }> {
    const address = {
      addressLine1: lead.addressLine1,
      addressLine2: lead.addressLine2,
      city: lead.city,
      region: lead.region,
      postalCode: lead.postalCode,
      country: lead.country,
    };
    const hasAddress = Boolean(lead.addressLine1 || lead.city || lead.postalCode);
    const wantsProperty = hasAddress || input.createProject;

    if (!input.customerId) {
      if (input.propertyId) {
        throw AppError.badRequest(
          'customer_required',
          'Choose the client the property belongs to (customerId)',
        );
      }

      const { customer, property } = await this.customers.createInTx(tx, {
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        preferredChannel: lead.preferredChannel,
        notes: lead.notes,
        ...(wantsProperty && { property: address }),
      });

      return { customerId: customer.id, propertyId: property?.id ?? null };
    }

    await this.customers.requireInTx(tx, input.customerId);

    if (input.propertyId) {
      const property = await this.properties.requireInTx(tx, input.propertyId);

      if (property.customerId !== input.customerId) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'property_not_of_customer',
          'That property belongs to another client',
        );
      }

      return { customerId: input.customerId, propertyId: property.id };
    }

    const property = wantsProperty
      ? await this.properties.createInTx(tx, input.customerId, address)
      : null;

    return { customerId: input.customerId, propertyId: property?.id ?? null };
  }

  private async recordCreated(
    tx: Tx,
    row: LeadRow,
    sourceName: string | null,
    viaForm: boolean,
    ipAddress?: string | null,
  ): Promise<void> {
    await this.audit.record(tx, {
      action: 'lead.created',
      targetType: 'lead',
      targetId: row.id,
      after: pickAudited(row),
      ...(viaForm && { metadata: { viaForm, ipAddress: ipAddress ?? null } }),
    });
    await this.events.publish(tx, {
      type: 'lead.created',
      data: { leadId: row.id, name: row.name, sourceName, viaForm, ownerId: row.ownerId },
    });
  }

  private async toDto(tx: Tx, row: LeadRow): Promise<LeadDto> {
    return toLeadDto(row, await this.sourceNames(tx, [row]));
  }

  private async sourceNames(tx: Tx, rows: LeadRow[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((row) => row.sourceId).filter((id) => id !== null))];

    if (ids.length === 0) {
      return new Map();
    }

    const found = await tx
      .select({ id: leadSources.id, name: leadSources.name })
      .from(leadSources)
      .where(inArray(leadSources.id, ids));

    return new Map(found.map((source) => [source.id, source.name]));
  }

  private async requireRow(
    tx: Tx,
    id: string,
    forUpdate = false,
    onMissing: () => AppError = () => AppError.notFound('lead'),
  ): Promise<LeadRow> {
    const query = tx
      .select()
      .from(leads)
      .where(and(eq(leads.id, id), isNull(leads.deletedAt)));
    const [row] = forUpdate ? await query.for('update') : await query;

    if (!row) {
      throw onMissing();
    }

    return row;
  }
}

type EditableValues = Partial<Pick<LeadRow, (typeof EDITABLE)[number]>>;

function pickEditable(input: CreateLeadDto | UpdateLeadDto): EditableValues {
  const values: Record<string, unknown> = {};

  for (const key of EDITABLE) {
    const value = input[key];

    if (value === undefined || (value === null && REQUIRED.has(key))) {
      continue;
    }

    values[key] = value === '' ? null : value;
  }

  return values as EditableValues;
}

type ContactValues = Pick<
  LeadRow,
  | 'name'
  | 'email'
  | 'phone'
  | 'addressLine1'
  | 'addressLine2'
  | 'city'
  | 'region'
  | 'postalCode'
  | 'country'
  | 'message'
>;

/** The contact fields of a website form, trimmed, with empty boxes as nulls. */
function pickContact(input: LeadContactDto): ContactValues {
  const clean = (value: string | null | undefined) => {
    const trimmed = value?.trim();

    return trimmed ? trimmed : null;
  };

  return {
    name: input.name.trim(),
    email: clean(input.email)?.toLowerCase() ?? null,
    phone: clean(input.phone),
    addressLine1: clean(input.addressLine1),
    addressLine2: clean(input.addressLine2),
    city: clean(input.city),
    region: clean(input.region),
    postalCode: clean(input.postalCode),
    country: input.country ?? 'US',
    message: clean(input.message),
  };
}

function pickAudited(row: LeadRow): Record<string, unknown> {
  return {
    ...Object.fromEntries(EDITABLE.map((key) => [key, row[key]])),
    status: row.status,
    lostReason: row.lostReason,
  };
}

function idTaken(): AppError {
  return AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
}

export function toLeadDto(row: LeadRow, sourceNames: ReadonlyMap<string, string>): LeadDto {
  return {
    id: row.id,
    status: row.status,
    statusChangedAt: row.statusChangedAt,
    name: row.name,
    email: row.email,
    phone: row.phone,
    preferredChannel: row.preferredChannel,
    addressLine1: row.addressLine1,
    addressLine2: row.addressLine2,
    city: row.city,
    region: row.region,
    postalCode: row.postalCode,
    country: row.country,
    formattedAddress: formatAddress(row),
    message: row.message,
    pageUrl: row.pageUrl,
    notes: row.notes,
    sourceId: row.sourceId,
    sourceName: row.sourceId ? (sourceNames.get(row.sourceId) ?? null) : null,
    ownerId: row.ownerId,
    lostReason: row.lostReason,
    customerId: row.customerId,
    propertyId: row.propertyId,
    projectId: row.projectId,
    convertedAt: row.convertedAt,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
