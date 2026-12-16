import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { count, desc, eq, isNull } from 'drizzle-orm';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import { DatabaseService } from '../../database/database.service.js';
import { companies, companyMemberships } from '../../database/schema/index.js';
import { RequirePlatformRoles } from '../authz/decorators.js';

class AdminCompanyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  memberCount: number;

  @ApiProperty()
  createdAt: Date;
}

/**
 * Admin controls (web only) for Nechtr staff. Cross-company, so it uses the system database role.
 * Groundwork: plans, usage, catalog and support tools land here in phase 4.
 */
@ApiTags('admin')
@Controller({ path: 'admin', version: '1' })
export class AdminController {
  constructor(private readonly db: DatabaseService) {}

  @Get('companies')
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: list companies' })
  @ApiOkResponse({ type: [AdminCompanyDto] })
  listCompanies(@Query() query: PageQueryDto): Promise<AdminCompanyDto[]> {
    // TODO(admin): cursor pagination and an audit event for every cross-company read.
    return this.db.system((tx) =>
      tx
        .select({
          id: companies.id,
          name: companies.name,
          createdAt: companies.createdAt,
          memberCount: count(companyMemberships.id),
        })
        .from(companies)
        .leftJoin(companyMemberships, eq(companyMemberships.companyId, companies.id))
        .where(isNull(companies.deletedAt))
        .groupBy(companies.id)
        .orderBy(desc(companies.createdAt))
        .limit(query.limit),
    );
  }
}
