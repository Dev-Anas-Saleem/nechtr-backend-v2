import { HttpStatus, Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { bundleRules } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { AccessoriesService, type AccessoryWithBrand } from '../catalog/accessories.service.js';
import { CatalogService, type FixtureWithBrand } from '../catalog/catalog.service.js';
import type {
  AccessoryLineDto,
  AccessoryRefDto,
  BundlePreviewRequestDto,
  BundleRuleDto,
  CreateBundleRuleDto,
  UpdateBundleRuleDto,
} from './bundle-rules.dto.js';
import {
  applyBundleRules,
  effectiveRules,
  type BundleRule,
  type FixtureLineInput,
} from './bundle-rules.js';
import { toFixtureRef } from './fixture-ref.js';

type RuleRow = typeof bundleRules.$inferSelect;

/** An accessory line with what the API shows about it. */
export interface ResolvedAccessoryLine {
  accessory: AccessoryWithBrand;
  ruleId: string;
  ruleName: string;
  quantity: number;
  explanation: string;
}

const AUDITED = [
  'name',
  'fixtureId',
  'fixtureType',
  'accessoryId',
  'mode',
  'quantity',
  'groupSize',
  'loadFactor',
  'replacesRuleId',
  'active',
] as const;

const DEFAULT_LOAD_FACTOR = 0.8;

/**
 * Bundle rules: Nechtr's defaults (edited by staff) and each company's own. BOMs use the
 * effective set to add accessories for their fixtures.
 */
@Injectable()
export class BundleRulesService {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly context: RequestContext,
    private readonly catalog: CatalogService,
    private readonly accessories: AccessoriesService,
  ) {}

  // ---- Company ----

  /** Nechtr defaults first, then the company's own, each by name. */
  async list(): Promise<BundleRuleDto[]> {
    const { companyId } = this.context.requireTenant();

    return this.db.tenant(async (tx) => {
      const rows = await this.selectRules(tx);
      const inEffect = new Set(effectiveRules(rows.map(toRule), companyId).map((rule) => rule.id));

      return this.toDtos(tx, rows, inEffect);
    });
  }

  async create(input: CreateBundleRuleDto): Promise<BundleRuleDto> {
    const { companyId } = this.context.requireTenant();
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    return this.db.tenant(async (tx) => {
      const values = withDefaults(input);

      await this.validate(tx, values);

      if (input.replacesRuleId) {
        await this.requireReplaceable(tx, input.replacesRuleId);
      }

      const [created] = await tx
        .insert(bundleRules)
        .values({
          ...values,
          id,
          companyId,
          replacesRuleId: input.replacesRuleId ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .onConflictDoNothing({ target: bundleRules.id })
        .returning();

      if (!created) {
        const [existing] = await tx.select().from(bundleRules).where(eq(bundleRules.id, id));

        if (!existing || existing.companyId !== companyId) {
          throw AppError.conflict('id_conflict', 'This id is already used. Generate a new one.');
        }

        return this.toDto(tx, existing);
      }

      await this.audit.record(tx, {
        action: 'bundle_rule.created',
        targetType: 'bundle_rule',
        targetId: id,
        after: pickAudited(created),
      });

      return this.toDto(tx, created);
    });
  }

  async update(id: string, input: UpdateBundleRuleDto): Promise<BundleRuleDto> {
    const actor = this.context.requireActor();

    return this.db.tenant(async (tx) => {
      const before = await this.requireOwn(tx, id);

      if (before.version !== input.version) {
        throw AppError.versionConflict('bundle rule', await this.toDto(tx, before));
      }

      const merged = mergeUpdate(before, input);

      await this.validate(tx, merged);

      const [after] = await tx
        .update(bundleRules)
        .set({
          ...merged,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${bundleRules.version} + 1`,
        })
        .where(eq(bundleRules.id, id))
        .returning();

      await this.audit.record(tx, {
        action: 'bundle_rule.updated',
        targetType: 'bundle_rule',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.toDto(tx, after!);
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.tenant(async (tx) => {
      const before = await this.requireOwn(tx, id);

      await tx.delete(bundleRules).where(eq(bundleRules.id, id));
      await this.audit.record(tx, {
        action: 'bundle_rule.deleted',
        targetType: 'bundle_rule',
        targetId: id,
        before: pickAudited(before),
      });
    });
  }

  /** What the company's rules would add for these fixtures, without saving anything. */
  async preview(input: BundlePreviewRequestDto): Promise<AccessoryLineDto[]> {
    const lines = await this.db.tenant(async (tx) => {
      const fixtures = await this.catalog.requireActiveFixtures(
        tx,
        input.fixtures.map((line) => line.fixtureId),
      );

      return this.accessoryLinesInTx(
        tx,
        input.fixtures.map((line) => toFixtureLine(fixtures.get(line.fixtureId)!, line.quantity)),
      );
    });

    return lines.map(toAccessoryLineDto);
  }

  /** For BOMs: the accessory lines the company's rules add for these fixture lines. */
  async accessoryLinesInTx(tx: Tx, lines: FixtureLineInput[]): Promise<ResolvedAccessoryLine[]> {
    const { companyId } = this.context.requireTenant();
    const rows = await this.selectRules(tx);
    const rules = effectiveRules(rows.map(toRule), companyId);
    const accessories = await this.accessories.findInTx(
      tx,
      rules.map((rule) => rule.accessoryId),
    );
    const usable = new Map([...accessories].filter(([, accessory]) => accessory.active));
    const names = new Map(rows.map((row) => [row.id, row.name]));

    return applyBundleRules(lines, rules, usable).map((line) => ({
      ...line,
      accessory: usable.get(line.accessoryId)!,
      ruleName: names.get(line.ruleId)!,
    }));
  }

  // ---- Nechtr defaults (staff, system role, platform audit events) ----

  async listDefaults(): Promise<BundleRuleDto[]> {
    return this.db.system(async (tx) => {
      const rows = await tx
        .select()
        .from(bundleRules)
        .where(isNull(bundleRules.companyId))
        .orderBy(asc(bundleRules.name), asc(bundleRules.id));

      return this.toDtos(tx, rows, new Set(rows.filter((r) => r.active).map((r) => r.id)));
    });
  }

  async createDefault(input: CreateBundleRuleDto): Promise<BundleRuleDto> {
    const actor = this.context.requireActor();
    const id = input.id ?? newId();

    if (input.replacesRuleId) {
      throw AppError.badRequest('default_cannot_replace', 'Only company rules replace defaults');
    }

    return this.db.system(async (tx) => {
      const values = withDefaults(input);

      await this.validate(tx, values);

      const [created] = await tx
        .insert(bundleRules)
        .values({
          ...values,
          id,
          companyId: null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'bundle_rule.default_created',
        targetType: 'bundle_rule',
        targetId: id,
        after: pickAudited(created!),
      });

      return this.toDto(tx, created!);
    });
  }

  async updateDefault(id: string, input: UpdateBundleRuleDto): Promise<BundleRuleDto> {
    const actor = this.context.requireActor();

    return this.db.system(async (tx) => {
      const [before] = await tx
        .select()
        .from(bundleRules)
        .where(and(eq(bundleRules.id, id), isNull(bundleRules.companyId)))
        .for('update');

      if (!before) {
        throw AppError.notFound('bundle_rule');
      }

      if (before.version !== input.version) {
        throw AppError.versionConflict('bundle rule', await this.toDto(tx, before));
      }

      const merged = mergeUpdate(before, input);

      await this.validate(tx, merged);

      const [after] = await tx
        .update(bundleRules)
        .set({
          ...merged,
          updatedAt: new Date(),
          updatedBy: actor.userId,
          version: sql`${bundleRules.version} + 1`,
        })
        .where(eq(bundleRules.id, id))
        .returning();

      await this.audit.record(tx, {
        companyId: null,
        action: 'bundle_rule.default_updated',
        targetType: 'bundle_rule',
        targetId: id,
        before: pickAudited(before),
        after: pickAudited(after!),
      });

      return this.toDto(tx, after!);
    });
  }

  // ---- Helpers ----

  /** Under the app role RLS returns the defaults plus the company's own. */
  private selectRules(tx: Tx): Promise<RuleRow[]> {
    return tx
      .select()
      .from(bundleRules)
      .orderBy(
        sql`${bundleRules.companyId} IS NOT NULL`,
        asc(bundleRules.name),
        asc(bundleRules.id),
      );
  }

  private async requireOwn(tx: Tx, id: string): Promise<RuleRow> {
    // FOR UPDATE only sees rows the company may change, so look first to tell a default apart.
    const [visible] = await tx
      .select({ companyId: bundleRules.companyId })
      .from(bundleRules)
      .where(eq(bundleRules.id, id));

    if (visible && visible.companyId === null) {
      throw AppError.forbidden(
        'default_rule_read_only',
        'Nechtr default rules cannot be changed. Add a rule that replaces it instead.',
      );
    }

    const [row] = await tx.select().from(bundleRules).where(eq(bundleRules.id, id)).for('update');

    if (!row) {
      throw AppError.notFound('bundle_rule');
    }

    return row;
  }

  private async requireReplaceable(tx: Tx, ruleId: string): Promise<void> {
    const [target] = await tx.select().from(bundleRules).where(eq(bundleRules.id, ruleId));

    if (!target || target.companyId !== null) {
      throw unprocessable('rule_not_replaceable', 'Only a Nechtr default rule can be replaced');
    }

    const [already] = await tx
      .select({ id: bundleRules.id })
      .from(bundleRules)
      .where(eq(bundleRules.replacesRuleId, ruleId));

    if (already) {
      throw AppError.conflict(
        'default_already_replaced',
        'The company already has a rule replacing this default. Edit that one.',
        { ruleId: already.id },
      );
    }
  }

  /** Checks what the database cannot: the targets exist and fit the mode. */
  private async validate(tx: Tx, rule: RuleValues): Promise<void> {
    if (rule.fixtureId && rule.fixtureType) {
      throw unprocessable('rule_target_ambiguous', 'Give a fixture or a fixture type, not both');
    }

    if (rule.mode === 'per_group' && !rule.groupSize) {
      throw unprocessable('group_size_required', 'A per_group rule needs a groupSize');
    }

    if (rule.fixtureId) {
      await this.catalog.requireActiveFixtures(tx, [rule.fixtureId]);
    }

    const accessories = await this.accessories.requireActiveInTx(tx, [rule.accessoryId]);

    if (rule.mode === 'per_watts' && !accessories.get(rule.accessoryId)!.capacityW) {
      throw unprocessable(
        'accessory_has_no_capacity',
        'A per_watts rule needs an accessory with a capacity in watts, like a transformer',
      );
    }
  }

  private async toDto(tx: Tx, row: RuleRow): Promise<BundleRuleDto> {
    const inEffect = new Set<string>();

    if (row.active) {
      if (row.companyId !== null) {
        inEffect.add(row.id);
      } else if (this.context.tenant?.companyId) {
        const [replacing] = await tx
          .select({ id: bundleRules.id })
          .from(bundleRules)
          .where(eq(bundleRules.replacesRuleId, row.id));

        if (!replacing) {
          inEffect.add(row.id);
        }
      } else {
        inEffect.add(row.id);
      }
    }

    const [dto] = await this.toDtos(tx, [row], inEffect);

    return dto!;
  }

  private async toDtos(tx: Tx, rows: RuleRow[], inEffect: Set<string>): Promise<BundleRuleDto[]> {
    const fixtures = await this.catalog.findFixtures(
      tx,
      rows.map((row) => row.fixtureId).filter((id): id is string => id !== null),
    );
    const accessories = await this.accessories.findInTx(
      tx,
      rows.map((row) => row.accessoryId),
    );

    return rows.map((row) => toBundleRuleDto(row, fixtures, accessories, inEffect.has(row.id)));
  }
}

type RuleValues = Pick<RuleRow, Exclude<(typeof AUDITED)[number], 'replacesRuleId'>>;

function withDefaults(input: CreateBundleRuleDto): RuleValues {
  return {
    name: input.name,
    fixtureId: input.fixtureId ?? null,
    fixtureType: input.fixtureType ?? null,
    accessoryId: input.accessoryId,
    mode: input.mode,
    quantity: input.quantity ?? 1,
    groupSize: input.mode === 'per_group' ? (input.groupSize ?? null) : null,
    loadFactor: input.mode === 'per_watts' ? (input.loadFactor ?? DEFAULT_LOAD_FACTOR) : null,
    active: input.active ?? true,
  };
}

function mergeUpdate(before: RuleRow, input: UpdateBundleRuleDto): RuleValues {
  const mode = input.mode ?? before.mode;

  return withDefaults({
    name: input.name ?? before.name,
    fixtureId: input.fixtureId !== undefined ? input.fixtureId : before.fixtureId,
    fixtureType: input.fixtureType !== undefined ? input.fixtureType : before.fixtureType,
    accessoryId: input.accessoryId ?? before.accessoryId,
    mode,
    quantity: input.quantity ?? before.quantity,
    groupSize: input.groupSize !== undefined ? input.groupSize : before.groupSize,
    loadFactor: input.loadFactor !== undefined ? input.loadFactor : before.loadFactor,
    active: input.active ?? before.active,
  });
}

function unprocessable(code: string, message: string): AppError {
  return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message);
}

function pickAudited(row: RuleRow): Record<string, unknown> {
  return Object.fromEntries(AUDITED.map((key) => [key, row[key]]));
}

function toRule(row: RuleRow): BundleRule {
  return {
    id: row.id,
    companyId: row.companyId,
    name: row.name,
    fixtureId: row.fixtureId,
    fixtureType: row.fixtureType,
    accessoryId: row.accessoryId,
    mode: row.mode,
    quantity: row.quantity,
    groupSize: row.groupSize,
    loadFactor: row.loadFactor,
    replacesRuleId: row.replacesRuleId,
    active: row.active,
  };
}

export function toFixtureLine(fixture: FixtureWithBrand, quantity: number): FixtureLineInput {
  return {
    fixtureId: fixture.id,
    fixtureType: fixture.fixtureType,
    wattage: fixture.wattage,
    quantity,
  };
}

export function toAccessoryRef(accessory: AccessoryWithBrand): AccessoryRefDto {
  return {
    id: accessory.id,
    brandName: accessory.brandName,
    model: accessory.model,
    name: accessory.name,
    kind: accessory.kind,
    unit: accessory.unit,
    active: accessory.active,
  };
}

export function toAccessoryLineDto(line: ResolvedAccessoryLine): AccessoryLineDto {
  return {
    accessory: toAccessoryRef(line.accessory),
    ruleId: line.ruleId,
    ruleName: line.ruleName,
    quantity: line.quantity,
    explanation: line.explanation,
  };
}

function toBundleRuleDto(
  row: RuleRow,
  fixtures: Map<string, FixtureWithBrand>,
  accessories: Map<string, AccessoryWithBrand>,
  inEffect: boolean,
): BundleRuleDto {
  const fixture = row.fixtureId ? fixtures.get(row.fixtureId) : undefined;

  return {
    id: row.id,
    scope: row.companyId === null ? 'nechtr' : 'company',
    name: row.name,
    fixture: fixture ? toFixtureRef(fixture) : null,
    fixtureType: row.fixtureType,
    accessory: toAccessoryRef(accessories.get(row.accessoryId)!),
    mode: row.mode,
    quantity: row.quantity,
    groupSize: row.groupSize,
    loadFactor: row.loadFactor,
    replacesRuleId: row.replacesRuleId,
    active: row.active,
    inEffect,
    version: row.version,
  };
}
