import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { RequestContext } from '../common/request-context.js';
import { APP_ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import * as schema from './schema/index.js';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export interface TenantScope {
  companyId: string | null;
  userId: string | null;
}

/**
 * Two connection pools, two database roles:
 *
 * - `tenant()` uses nechtr_app. Each transaction sets app.company_id and app.user_id, and
 *   PostgreSQL row-level security filters every table by them. A query that forgets a
 *   `WHERE company_id = ...` still cannot read another company's rows.
 * - `system()` uses nechtr_system (BYPASSRLS) for platform work: job relay, sweeper, identity
 *   resolution and admin routes. Use it only where cross-company access is the point.
 */
@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);

  private readonly appPool: pg.Pool;

  private readonly systemPool: pg.Pool;

  private readonly appDb: Db;

  private readonly systemDb: Db;

  constructor(
    @Inject(APP_ENV)
    env: Env,
    private readonly context: RequestContext,
  ) {
    this.appPool = this.createPool(env.DATABASE_URL, env.DATABASE_POOL_MAX, 'app');
    this.systemPool = this.createPool(
      env.DATABASE_SYSTEM_URL,
      Math.max(2, Math.ceil(env.DATABASE_POOL_MAX / 2)),
      'system',
    );
    this.appDb = drizzle(this.appPool, { schema });
    this.systemDb = drizzle(this.systemPool, { schema });
  }

  /**
   * Runs `fn` in a transaction scoped to a company. By default the scope comes from the current
   * request or job context; pass `scope` to override (for example, while creating a company).
   */
  async tenant<T>(fn: (tx: Tx) => Promise<T>, scope?: Partial<TenantScope>): Promise<T> {
    const companyId =
      scope && 'companyId' in scope ? scope.companyId : (this.context.tenant?.companyId ?? null);
    const userId = scope && 'userId' in scope ? scope.userId : (this.context.actor?.userId ?? null);

    return this.appDb.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT set_config('app.company_id', ${companyId ?? ''}, true),
                   set_config('app.user_id', ${userId ?? ''}, true)`,
      );

      return fn(tx);
    });
  }

  /** Runs `fn` in a transaction with cross-company access. */
  async system<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.systemDb.transaction(fn);
  }

  async ping(): Promise<void> {
    await this.systemPool.query('SELECT 1');
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.appPool.end(), this.systemPool.end()]);
  }

  private createPool(connectionString: string, max: number, name: string): pg.Pool {
    const pool = new pg.Pool({
      connectionString,
      max,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      application_name: `nechtr-${name}`,
    });

    pool.on('error', (error) => this.logger.error({ err: error, pool: name }, 'Idle client error'));

    return pool;
  }
}
