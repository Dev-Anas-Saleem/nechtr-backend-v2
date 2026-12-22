import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { MemberDto } from '../companies/companies.dto.js';
import { MembersService } from './members.service.js';
import { UpdateMemberDto } from './team.dto.js';

@ApiTags('team')
@Controller({ path: 'companies/current', version: '1' })
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Patch('members/:userId')
  @RequirePermissions('company.members.manage')
  @ApiOperation({ summary: "Change a member's role (audited)" })
  @ApiOkResponse({ type: MemberDto })
  @ApiNotFoundResponse({ description: 'member_not_found' })
  @ApiConflictResponse({ description: 'version_conflict, or last_owner' })
  changeRole(
    @Param('userId', new ParseUUIDPipe()) userId: string,
    @Body() body: UpdateMemberDto,
  ): Promise<MemberDto> {
    return this.members.changeRole(userId, body);
  }

  @Delete('members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.members.manage')
  @ApiOperation({ summary: 'Remove a member; they lose access at once (audited)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'member_not_found' })
  @ApiConflictResponse({ description: 'last_owner' })
  remove(@Param('userId', new ParseUUIDPipe()) userId: string): Promise<void> {
    return this.members.remove(userId);
  }

  @Post('leave')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'Leave the company yourself (audited)' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'last_owner: make someone else an owner first' })
  leave(): Promise<void> {
    return this.members.leave();
  }
}
