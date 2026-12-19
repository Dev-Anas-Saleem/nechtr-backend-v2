import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { PDFDocument } from 'pdf-lib';

import { documents, proposals, proposalSignatures } from '../../database/schema/index.js';
import { CompaniesService } from '../companies/companies.service.js';
import { CompanySettingsService } from '../companies/company-settings.service.js';
import {
  DocumentTemplateFor,
  type DocumentTemplate,
  type RenderedPdf,
} from '../documents/document-template.js';
import type { DocumentRow } from '../documents/documents.service.js';
import { parseHexColor, PdfWriter } from '../documents/pdf-writer.js';
import { PermanentJobError, type JobContext } from '../jobs/job-handler.js';
import { ObjectStorage } from '../media/object-storage.js';
import { formatMoney } from './money.js';
import { sha256Hex } from './proposal-signing.service.js';

/**
 * The signed copy: the exact PDF the client signed, unchanged, followed by a signature
 * certificate (who signed, which option and price, when, from where, what they agreed to, and
 * the SHA-256 of the pages before it). Refuses to build if the stored proposal PDF no longer
 * matches the fingerprint taken at signing.
 */
@Injectable()
@DocumentTemplateFor('signed_proposal')
export class SignedProposalDocument implements DocumentTemplate {
  constructor(
    private readonly companies: CompaniesService,
    private readonly settings: CompanySettingsService,
    private readonly storage: ObjectStorage,
  ) {}

  async render(ctx: JobContext, document: DocumentRow): Promise<RenderedPdf> {
    const found = await ctx.tenant(async (tx) => {
      const [proposal] = await tx
        .select()
        .from(proposals)
        .where(eq(proposals.signedDocumentId, document.id));
      const [signature] = proposal
        ? await tx
            .select()
            .from(proposalSignatures)
            .where(eq(proposalSignatures.proposalId, proposal.id))
        : [];
      const [original] = signature
        ? await tx.select().from(documents).where(eq(documents.id, signature.documentId))
        : [];

      return proposal && signature && original
        ? {
            proposal,
            signature,
            original,
            settings: await this.settings.getInTx(tx),
          }
        : null;
    });

    if (!found) {
      throw new PermanentJobError(
        'signature_not_found',
        `No signature for document ${document.id}`,
      );
    }

    const { proposal, signature, original, settings } = found;
    const stored = await this.storage.get(original.storageKey);

    if (!stored) {
      throw new Error(`The signed PDF ${original.storageKey} is not in storage yet`);
    }

    if (sha256Hex(stored.body) !== signature.documentSha256) {
      throw new PermanentJobError(
        'original_changed',
        'The stored proposal PDF does not match the one the client signed',
      );
    }

    const company = await this.companies.getCurrent();
    const when = (at: Date) =>
      `${new Intl.DateTimeFormat('en-US', {
        dateStyle: 'long',
        timeStyle: 'long',
        timeZone: settings.timezone,
      }).format(at)} (${at.toISOString()})`;
    const certificate = await PdfWriter.create({
      title: `Signature certificate: proposal ${proposal.number}`,
      footer: `${company.name}  ·  Proposal ${proposal.number}  ·  Signature certificate`,
      accent: parseHexColor(company.branding.primaryColor),
    });

    certificate.title('Signature certificate');
    certificate.paragraph(
      `${signature.signerName} signed proposal ${proposal.number} from ${company.name} electronically. The pages before this one are the proposal exactly as it was signed.`,
      { quiet: true },
    );
    certificate.heading('What was signed');
    certificate.fields([
      ['Proposal', `${proposal.number}: ${proposal.title}`],
      ['Option chosen', signature.optionName],
      ['Total', formatMoney(signature.totalCents, signature.currency)],
      [
        'Deposit to start',
        signature.depositCents > 0 ? formatMoney(signature.depositCents, signature.currency) : null,
      ],
      ['Document SHA-256', signature.documentSha256],
    ]);
    certificate.heading('Who signed, and how');
    certificate.fields([
      ['Name', signature.signerName],
      ['Email', signature.signerEmail],
      ['Signed at', when(signature.signedAt)],
      ['Method', signature.method === 'drawn' ? 'Drawn and typed signature' : 'Typed signature'],
      ['IP address', signature.ipAddress],
      ['Device', signature.userAgent],
      ['Sent on', proposal.sentAt ? when(proposal.sentAt) : null],
    ]);
    certificate.heading('Signature');

    const drawn = signature.signaturePng
      ? await certificate.embedImage(Buffer.from(signature.signaturePng, 'base64'), 'image/png')
      : null;

    if (drawn) {
      certificate.image(drawn, 260, 90);
    }

    await certificate.signatureLine(signature.signerName);
    certificate.heading('What the signer agreed to');
    certificate.paragraph(signature.consentText);

    const pages = await certificate.save();
    const merged = await PDFDocument.load(stored.body);
    const certificatePdf = await PDFDocument.load(pages.bytes);
    const copied = await merged.copyPages(certificatePdf, certificatePdf.getPageIndices());

    for (const page of copied) {
      merged.addPage(page);
    }

    merged.setTitle(`Signed proposal ${proposal.number}: ${proposal.title}`);

    return { bytes: await merged.save(), pageCount: merged.getPageCount() };
  }
}
