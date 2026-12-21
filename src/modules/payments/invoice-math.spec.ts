import {
  invoiceViewStatus,
  platformFeeCents,
  proposalInvoiceAmount,
  totalsOf,
} from './invoice-math.js';

describe('invoice math', () => {
  it('rounds each line, then tax on the subtotal', () => {
    const totals = totalsOf(
      [
        { description: ' Visit ', quantity: 1, unitPriceCents: 12_500 },
        { description: 'Wire', quantity: 12.5, unitPriceCents: 87 },
      ],
      8.25,
    );

    expect(totals.lines.map((line) => line.amountCents)).toEqual([12_500, 1_088]);
    expect(totals.lines[0]!.description).toBe('Visit');
    expect(totals).toMatchObject({ subtotalCents: 13_588, taxCents: 1_121, totalCents: 14_709 });
  });

  it('shows partly paid and overdue without storing them', () => {
    const open = { status: 'open' as const, amountPaidCents: 0, dueOn: '2026-12-31' };

    expect(invoiceViewStatus(open, '2026-12-20')).toBe('open');
    expect(invoiceViewStatus({ ...open, amountPaidCents: 1 }, '2026-12-20')).toBe('partially_paid');
    expect(invoiceViewStatus(open, '2027-01-01')).toBe('overdue');
    expect(invoiceViewStatus({ ...open, status: 'paid' }, '2027-01-01')).toBe('paid');
  });

  it('bills a deposit once, progress below what is left, and the rest at the end', () => {
    const billing = { totalCents: 100_000, depositCents: 50_000, invoiced: [] };

    expect(proposalInvoiceAmount(billing, 'deposit')).toEqual({ amountCents: 50_000 });
    expect(proposalInvoiceAmount(billing, 'final')).toEqual({ amountCents: 100_000 });

    const afterDeposit = { ...billing, invoiced: [{ kind: 'deposit', totalCents: 50_000 }] };

    expect(proposalInvoiceAmount(afterDeposit, 'deposit')).toMatchObject({
      code: 'deposit_already_invoiced',
    });
    expect(proposalInvoiceAmount(afterDeposit, 'progress', 20_000)).toEqual({
      amountCents: 20_000,
    });
    expect(proposalInvoiceAmount(afterDeposit, 'progress', 50_000)).toMatchObject({
      code: 'amount_too_high',
    });
    expect(proposalInvoiceAmount(afterDeposit, 'final')).toEqual({ amountCents: 50_000 });
    expect(
      proposalInvoiceAmount(
        { ...billing, invoiced: [{ kind: 'final', totalCents: 100_000 }] },
        'deposit',
      ),
    ).toMatchObject({ code: 'already_fully_invoiced' });
    expect(proposalInvoiceAmount({ ...billing, depositCents: 0 }, 'deposit')).toMatchObject({
      code: 'no_deposit',
    });
  });

  it("works out Nechtr's fee in basis points", () => {
    expect(platformFeeCents(90_069, 0)).toBe(0);
    expect(platformFeeCents(90_069, 100)).toBe(901);
  });
});
