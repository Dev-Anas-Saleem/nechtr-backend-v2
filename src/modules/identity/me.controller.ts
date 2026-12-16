import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';

import { RequestContext } from '../../common/request-context.js';
import { Authenticated } from '../authz/decorators.js';
import { COMPANY_ROLES, PLATFORM_ROLES } from '../authz/permissions.js';
import { IdentityService } from './identity.service.js';

class MembershipDto {
  @ApiProperty({ format: 'uuid' })
  companyId: string;

  @ApiProperty()
  companyName: string;

  @ApiProperty({ enum: COMPANY_ROLES })
  role: string;
}

class MeDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ enum: PLATFORM_ROLES, nullable: true })
  platformRole: string | null;

  @ApiProperty({ type: [MembershipDto] })
  memberships: MembershipDto[];
}

@ApiTags('identity')
@Controller({ path: 'me', version: '1' })
export class MeController {
  constructor(
    private readonly identity: IdentityService,
    private readonly context: RequestContext,
  ) {}

  @Get()
  @Authenticated()
  @ApiOperation({ summary: 'The signed-in user and the companies they belong to' })
  @ApiOkResponse({ type: MeDto })
  async me(): Promise<MeDto> {
    const actor = this.context.requireActor();

    return {
      id: actor.userId,
      email: actor.email,
      platformRole: actor.platformRole,
      memberships: await this.identity.listMemberships(actor.userId),
    };
  }
}
