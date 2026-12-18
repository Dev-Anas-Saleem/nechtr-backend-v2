import type { BundleRuleMode, FixtureType } from '../../database/schema/index.js';

/** A fixture line on a parts list, as bundle rules see it. */
export interface FixtureLineInput {
  fixtureId: string;
  fixtureType: FixtureType;
  /** Watts per fixture; null counts as 0 for transformer sizing. */
  wattage: number | null;
  quantity: number;
}

export interface BundleRule {
  id: string;
  companyId: string | null;
  name: string;
  fixtureId: string | null;
  fixtureType: FixtureType | null;
  accessoryId: string;
  mode: BundleRuleMode;
  quantity: number;
  groupSize: number | null;
  loadFactor: number | null;
  replacesRuleId: string | null;
  active: boolean;
}

export interface AccessoryInput {
  id: string;
  capacityW: number | null;
  packSize: number | null;
}

export interface AccessoryLine {
  accessoryId: string;
  ruleId: string;
  quantity: number;
  /** Plain words a contractor can check: "1 per fixture × 12 fixtures". */
  explanation: string;
}

/**
 * The rules that apply to a company: its own active rules, plus each active Nechtr default that
 * none of its rules replaces. A company rule that replaces a default and is inactive switches the
 * default off.
 */
export function effectiveRules(rules: BundleRule[], companyId: string): BundleRule[] {
  const own = rules.filter((rule) => rule.companyId === companyId);
  const replaced = new Set(own.map((rule) => rule.replacesRuleId).filter(Boolean));
  const defaults = rules.filter(
    (rule) => rule.companyId === null && rule.active && !replaced.has(rule.id),
  );

  return [...defaults, ...own.filter((rule) => rule.active)];
}

/**
 * Accessory lines for a set of fixture lines, one per rule that adds anything. Quantities are
 * rounded up to whole units, then to whole packs.
 */
export function applyBundleRules(
  lines: FixtureLineInput[],
  rules: BundleRule[],
  accessories: Map<string, AccessoryInput>,
): AccessoryLine[] {
  const result: AccessoryLine[] = [];

  for (const rule of rules) {
    const accessory = accessories.get(rule.accessoryId);

    if (!accessory) {
      continue;
    }

    const matching = lines.filter((line) => appliesTo(rule, line));
    const count = matching.reduce((sum, line) => sum + line.quantity, 0);

    if (count === 0) {
      continue;
    }

    const computed = compute(rule, accessory, matching, count);

    if (!computed || computed.raw <= 0) {
      continue;
    }

    const quantity = roundToPack(computed.raw, accessory.packSize);

    result.push({
      accessoryId: rule.accessoryId,
      ruleId: rule.id,
      quantity,
      explanation:
        quantity === Math.ceil(computed.raw)
          ? computed.explanation
          : `${computed.explanation}, rounded up to packs of ${accessory.packSize}`,
    });
  }

  return result;
}

function appliesTo(rule: BundleRule, line: FixtureLineInput): boolean {
  if (rule.fixtureId) {
    return rule.fixtureId === line.fixtureId;
  }

  if (rule.fixtureType) {
    return rule.fixtureType === line.fixtureType;
  }

  return true;
}

function compute(
  rule: BundleRule,
  accessory: AccessoryInput,
  matching: FixtureLineInput[],
  count: number,
): { raw: number; explanation: string } | null {
  const fixtures = plural(count, 'fixture');

  switch (rule.mode) {
    case 'per_fixture':
      return {
        raw: count * rule.quantity,
        explanation: `${formatNumber(rule.quantity)} per fixture × ${fixtures}`,
      };

    case 'per_group': {
      const groupSize = rule.groupSize ?? 1;
      const groups = Math.ceil(count / groupSize);

      return {
        raw: groups * rule.quantity,
        explanation: `${formatNumber(rule.quantity)} per ${groupSize} fixtures × ${fixtures}`,
      };
    }

    case 'per_watts': {
      if (!accessory.capacityW) {
        return null;
      }

      const watts = matching.reduce((sum, line) => sum + line.quantity * (line.wattage ?? 0), 0);
      const loadFactor = rule.loadFactor ?? 0.8;
      const usable = accessory.capacityW * loadFactor;
      const units = Math.ceil(watts / usable - 1e-9);

      return {
        raw: units * rule.quantity,
        explanation: `${formatNumber(watts)} W on ${fixtures}, ${formatNumber(usable)} W usable per ${accessory.capacityW} W unit at ${Math.round(loadFactor * 100)}% load`,
      };
    }
  }
}

function roundToPack(raw: number, packSize: number | null): number {
  const units = Math.ceil(raw - 1e-9);

  return packSize ? Math.ceil(units / packSize) * packSize : units;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}
