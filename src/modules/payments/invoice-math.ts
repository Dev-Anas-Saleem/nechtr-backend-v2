import type { InvoiceLine, InvoiceStatus } from '../../database/schema/index.js';

export interface LineInput {
  description: string;
  quantity: number;
  unitPriceCents: number;
}

export interface InvoiceTotals {
  lines: InvoiceLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
}

/** Each line's amount rounded to the cent, then tax on the subtotal, rounded half up. */
export function totalsOf(lines: readonly LineInput[], taxRatePercent: number): InvoiceTotals {
  const priced = lines.map((line) => ({
    description: line.description.trim(),
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    amountCents: Math.round(line.quantity * line.unitPriceCents),
  }));
  const subtotalCents = priced.reduce((sum, line) => sum + line.amountCents, 0);
  const taxCents = Math.round((subtotalCents * taxRatePercent) / 100);

  return { lines: priced, subtotalCents, taxCents, totalCents: subtotalCents + taxCents };
}

/**
 * What a client and the office see: draft, open, partially_paid, overdue, paid or void. Partly
 * paid and overdue come from the amounts and the due date, so they never go stale.
 */
export const INVOICE_VIEW_STATUSES = [
  'draft',
  'open',
  'partially_paid',
  'overdue',
  'paid',
  'void',
] as const;
export type InvoiceViewStatus = (typeof INVOICE_VIEW_STATUSES)[number];

export function invoiceViewStatus(
  row: { status: InvoiceStatus; amountPaidCents: number; dueOn: string | null },
  today = new Date().toISOString().slice(0, 10),
): InvoiceViewStatus {
  if (row.status !== 'open') {
    return row.status;
  }

  if (row.dueOn && row.dueOn < today) {
    return 'overdue';
  }

  return row.amountPaidCents > 0 ? 'partially_paid' : 'open';
}

export interface ProposalBilling {
  totalCents: number;
  depositCents: number;
  /** Totals of the proposal's invoices that are not void. */
  invoiced: { kind: string; totalCents: number }[];
}

/**
 * The amount of the next invoice of a signed proposal: the deposit it asked for, a progress
 * payment of a chosen amount, or the balance left once everything else is billed. Null with a
 * reason when there is nothing to bill.
 */
export function proposalInvoiceAmount(
  billing: ProposalBilling,
  kind: 'deposit' | 'progress' | 'final',
  requestedCents?: number,
): { amountCents: number } | { reason: string; code: string } {
  const invoicedCents = billing.invoiced.reduce((sum, invoice) => sum + invoice.totalCents, 0);
  const leftCents = billing.totalCents - invoicedCents;

  if (billing.invoiced.some((invoice) => invoice.kind === 'final')) {
    return {
      code: 'already_fully_invoiced',
      reason: 'The balance of this proposal is already invoiced',
    };
  }

  if (kind === 'deposit') {
    if (billing.depositCents <= 0) {
      return { code: 'no_deposit', reason: 'This proposal asks for no deposit' };
    }

    if (billing.invoiced.some((invoice) => invoice.kind === 'deposit')) {
      return { code: 'deposit_already_invoiced', reason: 'The deposit is already invoiced' };
    }

    return { amountCents: Math.min(billing.depositCents, leftCents) };
  }

  if (leftCents <= 0) {
    return { code: 'already_fully_invoiced', reason: 'The whole proposal is already invoiced' };
  }

  if (kind === 'progress') {
    if (!requestedCents || requestedCents <= 0) {
      return { code: 'amount_required', reason: 'Give the amount of the progress payment' };
    }

    if (requestedCents >= leftCents) {
      return {
        code: 'amount_too_high',
        reason: 'A progress payment must be less than what is left; bill the balance instead',
      };
    }

    return { amountCents: requestedCents };
  }

  return { amountCents: leftCents };
}

/** Nechtr's cut of an online payment, in basis points (100 = 1%), rounded to the cent. */
export function platformFeeCents(amountCents: number, feeBps: number): number {
  return Math.round((amountCents * feeBps) / 10_000);
}
