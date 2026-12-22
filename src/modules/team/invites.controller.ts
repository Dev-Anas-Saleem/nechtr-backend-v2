import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { InvitesService } from './invites.service.js';
import { CreateInviteDto, InviteDto } from './team.dto.js';

/** The company's side of invites. */
@ApiTags('team')
@Controller({ path: 'companies/current/invites', version: '1' })
export class InvitesController {
  constructor(private readonly invites: InvitesService) {}

  @Get()
  @RequirePermissions('company.members.manage')
  @ApiOperation({ summary: 'Invites nobody has answered yet, newest first' })
  @ApiOkResponse({ type: [InviteDto] })
  list(): Promise<InviteDto[]> {
    return this.invites.list();
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('company.members.manage')
  @ApiOperation({ summary: 'Invite someone by email. Holds a seat until answered (audited)' })
  @ApiCreatedResponse({ type: InviteDto })
  @ApiConflictResponse({ description: 'already_member, or invite_exists (resend that one)' })
  @ApiResponse({ status: 402, description: 'plan_limit_reached or subscription_inactive' })
  create(@Body() body: CreateInviteDto): Promise<InviteDto> {
    return this.invites.create(body);
  }

  @Post(':inviteId/resend')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.members.manage')
  @ApiOperation({ summary: 'Email the same link again, with a fresh end date (audited)' })
  @ApiOkResponse({ type: InviteDto })
  @ApiNotFoundResponse({ description: 'invite_not_found: unknown, or already answered' })
  @ApiResponse({ status: 402, description: 'plan_limit_reached or subscription_inactive' })
  resend(@Param('inviteId', new ParseUUIDPipe()) inviteId: string): Promise<InviteDto> {
    return this.invites.resend(inviteId);
  }

  @Post(':inviteId/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.members.manage')
  @ApiOperation({ summary: 'Cancel an invite; its link stops working (audited)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'invite_not_found: unknown, or already answered' })
  revoke(@Param('inviteId', new ParseUUIDPipe()) inviteId: string): Promise<void> {
    return this.invites.revoke(inviteId);
  }
}
