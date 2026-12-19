import { createHash } from 'node:crypto';

import { HttpStatus, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { proposals, proposalSignatures } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import type { PublicCompanyDto } from '../client-links/client-links.dto.js';
import { ClientLinksService, type ClientLinkRow } from '../client-links/client-links.service.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { DomainEventsService } from '../jobs/events/domain-events.service.js';
import { ProjectsService } from '../projects/projects.service.js';
import type {
  DeclineProposalDto,
  ProposalSignatureDto,
  PublicProposalDto,
  SignProposalDto,
} from './proposals.dto.js';
import { ProposalsService, viewStatus, type ProposalRow } from './proposals.service.js';

export type SignatureRow = typeof proposalSignatures.$inferSelect;

/** Where and how the client signed, from the request. */
export interface SigningContext {
  ipAddress: string | null;
  userAgent: string | null;
}

/** A drawn signature is a small PNG; anything bigger is not a signature. */
const MAX_SIGNATURE_BYTES = 60 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** How long the client keeps their link (and so their signed copy) after signing. */
const KEEP_SIGNED_COPY_MS = 365 * 86_400_000;

/**
 * What the client agrees to by signing, in plain words: to sign electronically, that it counts
 * like a signature on paper, and that they can ask for paper (the ESIGN Act and UETA ask for
 * consent and intent). Stored word for word with each signature.
 */
export function consentText(companyName: string): string {
  return (
    `I agree to sign this proposal electronically. My typed name, and my drawn signature if I add one, ` +
    `are my signature and mean the same as signing on paper. I have read the proposal and accept the ` +
    `option I chose, its price and its terms. I can ask ${companyName} for a paper copy at any time.`
  );
}

/**
 * The homeowner's side of a proposal, through the client link it was sent with: read it, choose
 * an option and sign, or decline. Signing records the evidence (who, what exact PDF, which
 * option and price, when, from where), starts the signed copy with its signature certificate,
 * moves the project to won, and sends the client their copy.
 */
@Injectable()
export class ProposalSigningService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly events: DomainEventsService,
    private readonly proposals: ProposalsService,
    private readonly projects: ProjectsService,
    private readonly customers: CustomersService,
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly documents: DocumentsService,
    private readonly links: ClientLinksService,
  ) {}

  async view(token: string): Promise<PublicProposalDto> {
    const link = await this.resolve(token);
    const company = await this.publicCompany();

    return this.db.tenant(async (tx) => {
      const proposal = await this.proposals.requireInTx(tx, link.proposalId!);
      const customerName = await this.customerName(tx, proposal);

      await this.links.recordViewInTx(tx, link, {
        title: `Proposal ${proposal.number}: ${proposal.title}`,
        customerName,
      });

      return this.toPublicDto(tx, proposal, company);
    });
  }

  async sign(
    token: string,
    input: SignProposalDto,
    from: SigningContext,
  ): Promise<PublicProposalDto> {
    const link = await this.resolve(token);
    const company = await this.publicCompany();

    if (!input.agree) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'consent_required',
        'Tick the box to agree to sign electronically',
      );
    }

    const signaturePng = input.signatureImage ? parseSignature(input.signatureImage) : null;

    return this.db.tenant(async (tx) => {
      const proposal = await this.proposals.requireInTx(tx, link.proposalId!, true);

      this.requireOpen(proposal);

      const option = (await this.proposals.optionsOf(tx, proposal.id)).find(
        (candidate) => candidate.id === input.optionId,
      );

      if (!option?.price) {
        throw AppError.notFound('option');
      }

      const original = await this.documents.requireInTx(tx, proposal.documentId!);

      if ((await this.documents.statusInTx(tx, original)) !== 'ready' || !original.sha256) {
        throw AppError.conflict(
          'proposal_not_ready',
          'The proposal is still being prepared. Try again in a moment.',
        );
      }

      const customerName = await this.customerName(tx, proposal);
      const now = new Date();
      const [signature] = await tx
        .insert(proposalSignatures)
        .values({
          id: newId(),
          companyId: proposal.companyId,
          proposalId: proposal.id,
          optionId: option.id,
          clientLinkId: link.id,
          signerName: input.signerName.trim(),
          signerEmail: input.signerEmail?.trim() ?? null,
          method: signaturePng ? 'drawn' : 'typed',
          signaturePng: signaturePng?.toString('base64') ?? null,
          consentText: consentText(company.name),
          documentId: original.id,
          documentSha256: original.sha256,
          optionName: option.name,
          totalCents: option.price.totalCents,
          depositCents: option.price.depositCents,
          currency: proposal.currency,
          ipAddress: from.ipAddress,
          userAgent: from.userAgent?.slice(0, 500) ?? null,
          signedAt: now,
        })
        .returning();
      const { document: signedCopy } = await this.documents.createInTx(tx, {
        projectId: proposal.projectId,
        customerId: proposal.customerId,
        kind: 'signed_proposal',
        title: `Signed proposal ${proposal.number}: ${proposal.title}`,
      });
      const [signed] = await tx
        .update(proposals)
        .set({
          status: 'signed',
          acceptedOptionId: option.id,
          signedAt: now,
          signedDocumentId: signedCopy.id,
          updatedAt: now,
          version: sql`${proposals.version} + 1`,
        })
        .where(eq(proposals.id, proposal.id))
        .returning();

      await this.projects.advanceStageInTx(tx, proposal.projectId, 'won');
      await this.audit.record(tx, {
        action: 'proposal.signed',
        targetType: 'proposal',
        targetId: proposal.id,
        projectId: proposal.projectId,
        metadata: {
          number: proposal.number,
          signatureId: signature!.id,
          optionId: option.id,
          optionName: option.name,
          totalCents: option.price.totalCents,
          signerName: signature!.signerName,
          method: signature!.method,
          documentSha256: original.sha256,
          ipAddress: from.ipAddress,
          linkId: link.id,
          signedDocumentId: signedCopy.id,
        },
      });
      await this.events.publish(tx, {
        type: 'proposal.signed',
        projectId: proposal.projectId,
        data: {
          proposalId: proposal.id,
          number: proposal.number,
          title: proposal.title,
          optionName: option.name,
          totalCents: option.price.totalCents,
          depositCents: option.price.depositCents,
          currency: proposal.currency,
          signerName: signature!.signerName,
          customerName,
          sentBy: proposal.sentBy,
        },
      });

      // The client keeps this link for a year: it now opens their signed copy.
      await this.links.extendInTx(
        tx,
        link.id,
        new Date(now.getTime() + KEEP_SIGNED_COPY_MS),
        signedCopy.id,
      );
      await this.sendCopy(
        tx,
        { ...link, expiresAt: new Date(now.getTime() + KEEP_SIGNED_COPY_MS) },
        signed!,
        signature!,
      );

      return this.toPublicDto(tx, signed!, company);
    });
  }

  async decline(token: string, input: DeclineProposalDto): Promise<PublicProposalDto> {
    const link = await this.resolve(token);
    const company = await this.publicCompany();

    return this.db.tenant(async (tx) => {
      const proposal = await this.proposals.requireInTx(tx, link.proposalId!, true);

      this.requireOpen(proposal);

      const reason = input.reason?.trim() || null;
      const [declined] = await tx
        .update(proposals)
        .set({
          status: 'declined',
          declinedAt: new Date(),
          declineReason: reason,
          updatedAt: new Date(),
          version: sql`${proposals.version} + 1`,
        })
        .where(eq(proposals.id, proposal.id))
        .returning();

      await this.audit.record(tx, {
        action: 'proposal.declined',
        targetType: 'proposal',
        targetId: proposal.id,
        projectId: proposal.projectId,
        metadata: { number: proposal.number, reason, linkId: link.id },
      });
      await this.events.publish(tx, {
        type: 'proposal.declined',
        projectId: proposal.projectId,
        data: {
          proposalId: proposal.id,
          number: proposal.number,
          title: proposal.title,
          reason,
          customerName: await this.customerName(tx, proposal),
          sentBy: proposal.sentBy,
        },
      });

      return this.toPublicDto(tx, declined!, company);
    });
  }

  /** For the contractor: the signature on a proposal, if signed. */
  async signatureInTx(tx: Tx, proposalId: string): Promise<SignatureRow | null> {
    const [row] = await tx
      .select()
      .from(proposalSignatures)
      .where(eq(proposalSignatures.proposalId, proposalId));

    return row ?? null;
  }

  async signature(proposalId: string): Promise<ProposalSignatureDto> {
    return this.db.tenant(async (tx) => {
      await this.proposals.requireInTx(tx, proposalId);

      const row = await this.signatureInTx(tx, proposalId);

      if (!row) {
        throw AppError.notFound('signature');
      }

      return {
        id: row.id,
        optionId: row.optionId,
        optionName: row.optionName,
        totalCents: row.totalCents,
        depositCents: row.depositCents,
        currency: row.currency,
        signerName: row.signerName,
        signerEmail: row.signerEmail,
        method: row.method,
        signatureImage: row.signaturePng ? `data:image/png;base64,${row.signaturePng}` : null,
        consentText: row.consentText,
        documentId: row.documentId,
        documentSha256: row.documentSha256,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        signedAt: row.signedAt,
      };
    });
  }

  // ---- Internals ----

  private async resolve(token: string): Promise<ClientLinkRow> {
    const link = await this.links.resolve(token);

    if (link.purpose !== 'proposal' || !link.proposalId) {
      throw AppError.notFound('proposal');
    }

    return link;
  }

  /** Only a sent proposal still in date can be signed or declined. */
  private requireOpen(proposal: ProposalRow): void {
    const status = viewStatus(proposal);

    if (status === 'sent') {
      return;
    }

    if (status === 'expired' || status === 'withdrawn') {
      throw new AppError(
        HttpStatus.GONE,
        `proposal_${status}`,
        status === 'expired'
          ? 'This proposal has expired. Ask for a new one.'
          : 'This proposal was replaced or withdrawn. Ask for the latest one.',
      );
    }

    throw AppError.conflict(
      status === 'signed' ? 'proposal_already_signed' : 'proposal_declined',
      status === 'signed' ? 'This proposal is already signed' : 'This proposal was declined',
    );
  }

  /** Emails (or texts) the client their link, which now opens the signed copy. */
  private async sendCopy(
    tx: Tx,
    link: ClientLinkRow,
    proposal: ProposalRow,
    signature: SignatureRow,
  ): Promise<void> {
    const customer = proposal.customerId
      ? await this.customers.requireInTx(tx, proposal.customerId).catch(() => null)
      : null;
    const email = signature.signerEmail ?? customer?.email ?? null;
    const channel = email ? 'email' : customer?.phone ? 'sms' : null;

    if (!channel) {
      return;
    }

    await this.links.deliverInTx(tx, {
      purpose: 'proposal',
      documentId: proposal.signedDocumentId,
      proposalId: proposal.id,
      projectId: proposal.projectId,
      customerId: proposal.customerId,
      title: `Proposal ${proposal.number}: ${proposal.title}`,
      intent: 'signed',
      expiresAt: link.expiresAt,
      link,
      channel,
      to: channel === 'email' ? email! : undefined,
    });
  }

  private async toPublicDto(
    tx: Tx,
    row: ProposalRow,
    company: PublicCompanyDto,
  ): Promise<PublicProposalDto> {
    const proposal = await this.proposals.toDtoInTx(tx, row);
    const settings = await this.settings.getInTx(tx);
    const signature = row.status === 'signed' ? await this.signatureInTx(tx, row.id) : null;

    return {
      company,
      clientName: proposal.client?.name ?? null,
      number: proposal.number,
      title: proposal.title,
      intro: proposal.intro,
      terms: proposal.terms,
      warrantyTerms: settings.warrantyTerms,
      currency: proposal.currency,
      status: proposal.status,
      validUntil: row.validUntil!,
      options: proposal.options.map((option) => ({
        id: option.id,
        name: option.name,
        description: option.description,
        recommended: option.recommended,
        items: option.items,
        price: {
          materialsCents: option.price.materialsCents,
          laborCents: option.price.laborCents,
          subtotalCents: option.price.subtotalCents,
          discountCents: option.price.discountCents,
          taxCents: option.price.taxCents,
          totalCents: option.price.totalCents,
          depositCents: option.price.depositCents,
        },
      })),
      consentText: consentText(company.name),
      acceptedOptionId: row.acceptedOptionId,
      signedAt: row.signedAt,
      signerName: signature?.signerName ?? null,
      documentUrl: await this.documentUrl(tx, row),
    };
  }

  /** The signed copy once ready, else the proposal PDF once ready. */
  private async documentUrl(tx: Tx, row: ProposalRow): Promise<string | null> {
    for (const id of [row.signedDocumentId, row.documentId]) {
      const document = id ? await this.documents.requireInTx(tx, id).catch(() => null) : null;

      if (document && (await this.documents.statusInTx(tx, document)) === 'ready') {
        return this.documents.downloadUrl(document);
      }
    }

    return null;
  }

  private async publicCompany(): Promise<PublicCompanyDto> {
    const company = await this.companies.getCurrent();
    const settings = await this.settings.get();

    return {
      name: company.name,
      logoUrl: settings.logoUrl,
      contactEmail: settings.contactEmail,
      contactPhone: settings.contactPhone,
      website: settings.website,
    };
  }

  private async customerName(tx: Tx, proposal: ProposalRow): Promise<string | null> {
    const customer = proposal.customerId
      ? await this.customers.requireInTx(tx, proposal.customerId).catch(() => null)
      : null;

    return customer?.name ?? null;
  }
}

/** The PNG bytes of a `data:image/png;base64,...` signature, or 422. */
export function parseSignature(dataUrl: string): Buffer {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl.trim());
  const bytes = match ? Buffer.from(match[1]!, 'base64') : null;

  if (
    !bytes ||
    bytes.length > MAX_SIGNATURE_BYTES ||
    bytes.length < PNG_MAGIC.length ||
    !bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)
  ) {
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'signature_invalid',
      'A drawn signature must be a PNG data URL of at most 60 KB',
    );
  }

  return bytes;
}

/** Hex SHA-256, for checking a stored PDF is the one that was signed. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
