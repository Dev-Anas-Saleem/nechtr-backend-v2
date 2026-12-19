/** The settings a price depends on. */
export interface PricingSettings {
  laborRateCents: number;
  markupPercent: number;
  taxRatePercent: number;
  taxLabor: boolean;
  depositPercent: number;
}

export interface PriceInput {
  /** What the parts cost the contractor (a BOM total at supplier prices). */
  materialCostCents: number;
  laborHours: number;
  discountCents?: number;
}

export interface PriceBreakdown {
  materialCostCents: number;
  markupCents: number;
  /** Materials as the client sees them: cost plus markup. */
  materialsCents: number;
  laborCents: number;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  totalCents: number;
  depositCents: number;
}

/**
 * Prices a job from its material cost and labor hours with the company's settings. Pure, so a
 * proposal, an invoice and the app's live preview all get the same cents.
 *
 * Order: markup on materials, labor at the hourly rate, the discount off the subtotal (never below
 * zero), tax on what is taxable after its share of the discount, deposit as a share of the total.
 * Each step rounds half up to whole cents.
 */
export function priceJob(input: PriceInput, settings: PricingSettings): PriceBreakdown {
  const materialCostCents = Math.max(0, Math.round(input.materialCostCents));
  const markupCents = cents((materialCostCents * settings.markupPercent) / 100);
  const materialsCents = materialCostCents + markupCents;
  const laborCents = cents(Math.max(0, input.laborHours) * settings.laborRateCents);
  const subtotalCents = materialsCents + laborCents;
  const discountCents = Math.min(subtotalCents, Math.max(0, Math.round(input.discountCents ?? 0)));
  const taxableCents = materialsCents + (settings.taxLabor ? laborCents : 0);
  const taxableAfterDiscount =
    subtotalCents === 0 ? 0 : taxableCents - (discountCents * taxableCents) / subtotalCents;
  const taxCents = cents((taxableAfterDiscount * settings.taxRatePercent) / 100);
  const totalCents = subtotalCents - discountCents + taxCents;
  const depositCents = cents((totalCents * settings.depositPercent) / 100);

  return {
    materialCostCents,
    markupCents,
    materialsCents,
    laborCents,
    subtotalCents,
    discountCents,
    taxCents,
    totalCents,
    depositCents,
  };
}

/** Rounds half up to a whole cent, ignoring floating point dust (2.675 → 3, not 2). */
function cents(value: number): number {
  return Math.round(Number(value.toFixed(6)) + Number.EPSILON);
}
