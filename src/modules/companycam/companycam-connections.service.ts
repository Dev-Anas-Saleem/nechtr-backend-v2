import { randomBytes } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { newId } from '../../common/ids.js';
import { RequestContext } from '../../common/request-context.js';
import { SecretBox } from '../../common/secret-box.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService, type Tx } from '../../database/database.service.js';
import { companycamConnections, companycamProjectLinks } from '../../database/schema/index.js';
import { AuditService } from '../audit/audit.service.js';
import { CompanyCamApi, CompanyCamError, type CompanyCamTokens } from './api/companycam-api.js';
import { needsReconnect, notConfigured, notConnected, toAppError } from './companycam-errors.js';
import type { CompanyCamAuthorizeDto, CompanyCamStatusDto } from './companycam.dto.js';
import { signConnectState, verifyConnectState } from './connect-state.js';

export type ConnectionRow = typeof companycamConnections.$inferSelect;

/** Refresh a token this long before it ends, so it can't run out during a call. */
const REFRESH_EARLY_MS = 5 * 60_000;

/**
 * The company's CompanyCam account: connecting it with OAuth, keeping its tokens fresh (CompanyCam
 * replaces both on every refresh) and letting it go. Everything that calls CompanyCam for a
 * company goes through `call`.
 */
@Injectable()
export class CompanyCamConnectionsService {
  private readonly logger = new Logger(CompanyCamConnectionsService.name);

  private readonly box: SecretBox;

  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly api: CompanyCamApi,
    @Inject(APP_ENV) private readonly env: Env,
  ) {
    this.box = new SecretBox(env.INTEGRATIONS_SECRET);
  }

  async status(): Promise<CompanyCamStatusDto> {
    return this.toDto(await this.db.tenant((tx) => this.findInTx(tx)));
  }

  /** The CompanyCam page to approve access on. */
  start(): CompanyCamAuthorizeDto {
    this.requireConfigured();

    const state = signConnectState(this.caller(), this.env.INTEGRATIONS_SECRET);

    return { authorizeUrl: this.api.authorizeUrl(this.redirectUri(), state) };
  }

  /** Finishes connecting with what CompanyCam sent back to the app. */
  async complete(code: string, state: string): Promise<CompanyCamStatusDto> {
    this.requireConfigured();

    if (!verifyConnectState(state, this.caller(), this.env.INTEGRATIONS_SECRET)) {
      throw AppError.badRequest(
        'invalid_state',
        'This CompanyCam approval has expired or was started by someone else. Start again.',
      );
    }

    let tokens: CompanyCamTokens;
    let account: { id: string; name: string };

    try {
      tokens = await this.api.exchangeCode(code, this.redirectUri());
      account = await this.api.currentCompany(tokens.accessToken);
    } catch (error) {
      if (error instanceof CompanyCamError && error.code === 'unauthorized') {
        throw AppError.badRequest(
          'companycam_code_rejected',
          'CompanyCam did not accept the approval. Start again.',
        );
      }

      throw toAppError(error);
    }

    const { row, oldWebhookId } = await this.db.tenant((tx) => this.saveInTx(tx, tokens, account));

    await this.replaceWebhook(row, tokens.accessToken, oldWebhookId);

    return this.status();
  }

  /** Forgets the tokens and stops the webhook. Photos already brought in stay. */
  async disconnect(): Promise<void> {
    const before = await this.db.tenant((tx) => this.findInTx(tx));

    if (!before || before.status === 'disconnected') {
      return;
    }

    if (before.status === 'active' && before.webhookId) {
      const { webhookId } = before;

      // Best effort: without a connection the webhook route refuses, and CompanyCam turns it off.
      await this.call((token) => this.api.deleteWebhook(token, webhookId)).catch((error: unknown) =>
        this.logger.warn({ err: error }, 'CompanyCam webhook not removed'),
      );
    }

    await this.db.tenant(async (tx) => {
      const [after] = await tx
        .update(companycamConnections)
        .set({
          status: 'disconnected',
          accessTokenSealed: null,
          refreshTokenSealed: null,
          tokenExpiresAt: null,
          webhookId: null,
          webhookTokenSealed: null,
          ...this.touched(),
        })
        .where(eq(companycamConnections.id, before.id))
        .returning();

      await this.audit.record(tx, {
        action: 'companycam.disconnected',
        targetType: 'companycam_connection',
        targetId: before.id,
        before: { status: before.status },
        after: { status: after!.status },
      });
    });
  }

  /**
   * Calls CompanyCam with a working access token. A token CompanyCam refuses is refreshed once;
   * when that fails too, the connection is marked `needs_reconnect` and 409 is thrown.
   */
  async call<T>(fn: (token: string) => Promise<T>): Promise<T> {
    this.requireConfigured();

    const token = await this.accessToken();

    try {
      return await fn(token);
    } catch (error) {
      if (!isUnauthorized(error)) {
        throw error;
      }
    }

    const fresh = await this.accessToken(token);

    try {
      return await fn(fresh);
    } catch (error) {
      if (!isUnauthorized(error)) {
        throw error;
      }

      await this.db.tenant((tx) => this.markNeedsReconnect(tx));

      throw needsReconnect();
    }
  }

  /** Throws 409 unless there is a working connection. */
  async requireActive(): Promise<void> {
    this.requireConfigured();

    const row = await this.db.tenant((tx) => this.findInTx(tx));

    if (!row || row.status === 'disconnected') {
      throw notConnected();
    }

    if (row.status === 'needs_reconnect') {
      throw needsReconnect();
    }
  }

  /** For the webhook route: the token a delivery must be signed with. */
  webhookToken(row: ConnectionRow): string | null {
    return row.status === 'active' && row.webhookTokenSealed
      ? this.box.open(row.webhookTokenSealed, sealContext('webhook_token', row.id))
      : null;
  }

  /** A token good for a few minutes at least, and different from `refused` if that is given. */
  private async accessToken(refused?: string): Promise<string> {
    const current = this.usableToken(await this.db.tenant((tx) => this.findInTx(tx)), refused);

    if (current) {
      return current;
    }

    // Refresh tokens work once. The row lock makes everyone else wait for the new pair, so the
    // call to CompanyCam happens inside the transaction on purpose.
    const token = await this.db.tenant(async (tx) => {
      const row = await this.findInTx(tx, true);
      const renewed = this.usableToken(row, refused);

      if (renewed) {
        return renewed;
      }

      try {
        const tokens = await this.api.refresh(
          this.box.open(row!.refreshTokenSealed!, sealContext('refresh_token', row!.id)),
        );

        await tx
          .update(companycamConnections)
          .set({ ...this.sealed(row!.id, tokens), updatedAt: new Date() })
          .where(eq(companycamConnections.id, row!.id));

        return tokens.accessToken;
      } catch (error) {
        if (!isUnauthorized(error)) {
          throw error;
        }

        // Returned, not thrown, so the new status is committed.
        await this.markNeedsReconnect(tx);

        return null;
      }
    });

    if (!token) {
      throw needsReconnect();
    }

    return token;
  }

  /** The stored access token if it can be used as it is. Throws 409 when there is no sign-in. */
  private usableToken(row: ConnectionRow | null, refused?: string): string | null {
    if (!row || row.status === 'disconnected') {
      throw notConnected();
    }

    if (row.status === 'needs_reconnect') {
      throw needsReconnect();
    }

    if (row.tokenExpiresAt!.getTime() < Date.now() + REFRESH_EARLY_MS) {
      return null;
    }

    const token = this.box.open(row.accessTokenSealed!, sealContext('access_token', row.id));

    return token === refused ? null : token;
  }

  private async saveInTx(
    tx: Tx,
    tokens: CompanyCamTokens,
    account: { id: string; name: string },
  ): Promise<{ row: ConnectionRow; oldWebhookId: string | null }> {
    const { companyId } = this.context.requireTenant();
    const before = await this.findInTx(tx, true);
    const id = before?.id ?? newId();
    const values = {
      ...this.sealed(id, tokens),
      status: 'active' as const,
      externalCompanyId: account.id,
      externalCompanyName: account.name,
      webhookId: null,
      webhookTokenSealed: null,
      connectedAt: new Date(),
    };
    const [row] = before
      ? await tx
          .update(companycamConnections)
          .set({ ...values, ...this.touched() })
          .where(eq(companycamConnections.id, id))
          .returning()
      : await tx
          .insert(companycamConnections)
          .values({
            ...values,
            id,
            companyId,
            createdBy: this.context.actor?.userId,
            updatedBy: this.context.actor?.userId,
          })
          .returning();
    const sameAccount = before?.externalCompanyId === account.id;

    // Project ids mean nothing in another CompanyCam account.
    const dropped =
      before && !sameAccount
        ? await tx.delete(companycamProjectLinks).returning({ id: companycamProjectLinks.id })
        : [];

    await this.audit.record(tx, {
      action: 'companycam.connected',
      targetType: 'companycam_connection',
      targetId: id,
      before: before && { status: before.status, account: before.externalCompanyName },
      after: { status: row!.status, account: account.name },
      metadata: { projectLinksRemoved: dropped.length },
    });

    return { row: row!, oldWebhookId: sameAccount ? before.webhookId : null };
  }

  /**
   * Asks CompanyCam to call Nechtr on new photos. It only calls https addresses, and a failure
   * here is not worth refusing the connection for: the regular check finds the photos too.
   */
  private async replaceWebhook(
    row: ConnectionRow,
    token: string,
    oldWebhookId: string | null,
  ): Promise<void> {
    try {
      if (oldWebhookId) {
        await this.api.deleteWebhook(token, oldWebhookId).catch((error: unknown) => {
          this.logger.warn({ err: error }, 'Old CompanyCam webhook not removed');
        });
      }

      const base = this.env.PUBLIC_API_BASE_URL.replace(/\/+$/, '');

      if (!base.startsWith('https://')) {
        return;
      }

      const secret = randomBytes(32).toString('hex');
      const webhookId = await this.api.createWebhook(
        token,
        `${base}/v1/webhooks/companycam/${row.id}`,
        secret,
      );

      await this.db.tenant((tx) =>
        tx
          .update(companycamConnections)
          .set({
            webhookId,
            webhookTokenSealed: this.box.seal(secret, sealContext('webhook_token', row.id)),
          })
          .where(eq(companycamConnections.id, row.id)),
      );
    } catch (error) {
      this.logger.warn({ err: error }, 'CompanyCam webhook not set up; relying on the scan');
    }
  }

  private async markNeedsReconnect(tx: Tx): Promise<void> {
    const before = await this.findInTx(tx, true);

    if (before?.status !== 'active') {
      return;
    }

    await tx
      .update(companycamConnections)
      .set({ status: 'needs_reconnect', updatedAt: new Date() })
      .where(eq(companycamConnections.id, before.id));
    await this.audit.record(tx, {
      action: 'companycam.sign_in_lost',
      targetType: 'companycam_connection',
      targetId: before.id,
      before: { status: 'active' },
      after: { status: 'needs_reconnect' },
    });
  }

  private async findInTx(tx: Tx, forUpdate = false): Promise<ConnectionRow | null> {
    const { companyId } = this.context.requireTenant();
    const query = tx
      .select()
      .from(companycamConnections)
      .where(eq(companycamConnections.companyId, companyId));
    const [row] = forUpdate ? await query.for('update') : await query;

    return row ?? null;
  }

  private sealed(id: string, tokens: CompanyCamTokens) {
    return {
      accessTokenSealed: this.box.seal(tokens.accessToken, sealContext('access_token', id)),
      refreshTokenSealed: this.box.seal(tokens.refreshToken, sealContext('refresh_token', id)),
      tokenExpiresAt: tokens.expiresAt,
    };
  }

  private touched() {
    return {
      updatedAt: new Date(),
      updatedBy: this.context.actor?.userId ?? null,
      version: sql`${companycamConnections.version} + 1`,
    };
  }

  private caller(): { companyId: string; userId: string } {
    return {
      companyId: this.context.requireTenant().companyId,
      userId: this.context.requireActor().userId,
    };
  }

  private redirectUri(): string {
    return (
      this.env.COMPANYCAM_REDIRECT_URI ??
      `${this.env.WEB_APP_URL.replace(/\/+$/, '')}/settings/integrations/companycam`
    );
  }

  private requireConfigured(): void {
    if (!this.api.configured) {
      throw notConfigured();
    }
  }

  private toDto(row: ConnectionRow | null): CompanyCamStatusDto {
    const connected = row !== null && row.status !== 'disconnected';

    return {
      available: this.api.configured,
      status: row?.status ?? 'not_connected',
      accountName: connected ? row.externalCompanyName : null,
      connectedAt: connected ? row.connectedAt : null,
      liveUpdates: row?.status === 'active' && row.webhookId !== null,
    };
  }
}

function sealContext(column: string, id: string): string {
  return `companycam.${column}:${id}`;
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof CompanyCamError && error.code === 'unauthorized';
}
