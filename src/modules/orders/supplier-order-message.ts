import { escapeHtml } from '../client-links/compose-message.js';
import { formatMoney } from '../proposals/money.js';

export interface SupplierOrderMessageInput {
  kind: 'order' | 'cancel';
  companyName: string;
  companyPhone: string | null;
  supplierName: string;
  number: number;
  accountNumber: string | null;
  shipTo: string | null;
  /** Already formatted, or null. */
  neededBy: string | null;
  notes: string | null;
  /** The office's note for this email. */
  note: string | null;
  reason?: string | null;
  currency: string;
  lines: Array<{
    sku: string | null;
    description: string;
    quantity: number;
    unit: string;
    unitPriceCents: number | null;
  }>;
}

/**
 * The email that places an order with a supplier (or calls it off): the order itself in the body,
 * so the counter can pick it without opening anything. Prices are what the contractor expects to
 * pay, so a wrong one gets caught before it ships.
 */
export function composeSupplierOrderMessage(input: SupplierOrderMessageInput): {
  subject: string;
  text: string;
  html: string;
} {
  const title = `Purchase order ${input.number}`;

  if (input.kind === 'cancel') {
    const text = [
      `Hello ${input.supplierName},`,
      '',
      `Please cancel ${title} from ${input.companyName}${input.accountNumber ? ` (account ${input.accountNumber})` : ''}.`,
      ...(input.reason ? ['', `Reason: ${input.reason}`] : []),
      '',
      'Thank you,',
      input.companyName,
    ].join('\n');

    return {
      subject: `Cancel: ${title} from ${input.companyName}`,
      text,
      html: `<!doctype html><html><body style="font-family:Helvetica,Arial,sans-serif;color:#1f1f24"><p style="white-space:pre-line">${escapeHtml(text)}</p></body></html>`,
    };
  }

  const money = (cents: number | null) =>
    cents === null ? 'please quote' : formatMoney(cents, input.currency);
  const details: Array<[string, string | null]> = [
    ['Account', input.accountNumber],
    ['Ship to', input.shipTo],
    ['Needed by', input.neededBy],
    ['Phone', input.companyPhone],
  ];
  const text = [
    `Hello ${input.supplierName},`,
    '',
    ...(input.note ? [input.note.trim(), ''] : []),
    `Please fill ${title} from ${input.companyName}:`,
    '',
    ...input.lines.map(
      (line) =>
        `${line.quantity} ${line.unit === 'ft' ? 'ft' : 'x'}  ${line.sku ? `${line.sku}  ` : ''}${line.description}  (${money(line.unitPriceCents)}${line.unit === 'ft' ? '/ft' : ' each'})`,
    ),
    '',
    ...details.flatMap(([label, value]) => (value ? [`${label}: ${value}`] : [])),
    ...(input.notes ? ['', input.notes] : []),
    '',
    'Please reply to confirm, with your order number and delivery date.',
    '',
    input.companyName,
  ].join('\n');
  const rows = input.lines
    .map(
      (line) =>
        `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${line.quantity}${line.unit === 'ft' ? ' ft' : ''}</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${escapeHtml(line.sku ?? '')}</td><td style="padding:6px 8px;border-bottom:1px solid #eee">${escapeHtml(line.description)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">${escapeHtml(money(line.unitPriceCents))}</td></tr>`,
    )
    .join('');
  const detailRows = details
    .flatMap(([label, value]) =>
      value
        ? [
            `<p style="margin:0 0 4px"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`,
          ]
        : [],
    )
    .join('');
  const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f6f7;font-family:Helvetica,Arial,sans-serif;color:#1f1f24">
<div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px">
<p style="margin:0 0 16px">Hello ${escapeHtml(input.supplierName)},</p>
${input.note ? `<p style="margin:0 0 16px;white-space:pre-line">${escapeHtml(input.note.trim())}</p>` : ''}
<p style="margin:0 0 16px">Please fill <strong>${escapeHtml(title)}</strong> from ${escapeHtml(input.companyName)}:</p>
<table style="border-collapse:collapse;width:100%;font-size:14px;margin:0 0 16px"><tr><th style="text-align:left;padding:6px 8px">Qty</th><th style="text-align:left;padding:6px 8px">Part</th><th style="text-align:left;padding:6px 8px">Item</th><th style="text-align:right;padding:6px 8px">Price</th></tr>${rows}</table>
${detailRows}
${input.notes ? `<p style="margin:16px 0 0;white-space:pre-line">${escapeHtml(input.notes)}</p>` : ''}
<p style="margin:24px 0 0;color:#6b6b75;font-size:13px">Please reply to confirm, with your order number and delivery date.</p>
</div></body></html>`;

  return { subject: `${title} from ${input.companyName}`, text, html };
}
