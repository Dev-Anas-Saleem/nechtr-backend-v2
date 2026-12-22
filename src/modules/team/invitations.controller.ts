import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGoneResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Authenticated, Public } from '../authz/decorators.js';
import { InvitesService } from './invites.service.js';
import { AnswerInvitationDto, InvitationDto, JoinedCompanyDto } from './team.dto.js';

/** The invited person's side: they may have no account yet, and are not a member yet. */
@ApiTags('team')
@Controller({ version: '1' })
export class InvitationsController {
  constructor(
    private readonly invites: InvitesService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get('public/invitations/:token')
  @Public()
  @ApiOperation({ summary: 'What an invite link is for, to show before sign-in' })
  @ApiOkResponse({ type: InvitationDto })
  @ApiNotFoundResponse({ description: 'invite_not_found' })
  @ApiGoneResponse({
    description: 'invite_expired, invite_revoked, invite_declined or invite_accepted',
  })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async preview(@Param('token') token: string, @Req() req: Request): Promise<InvitationDto> {
    await this.limiter.hit(`public:${req.ip ?? 'unknown'}`, this.env.PUBLIC_RATE_LIMIT_PER_MINUTE);

    return this.invites.preview(token);
  }

  @Get('me/invitations')
  @Authenticated()
  @ApiOperation({
    summary: "Open invites sent to the caller's verified email, for people who lost the link",
  })
  @ApiOkResponse({ type: [InvitationDto] })
  mine(): Promise<InvitationDto[]> {
    return this.invites.listMine();
  }

  @Post('me/invitations/accept')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @ApiOperation({ summary: 'Join the company, with the link token or the invitation id (audited)' })
  @ApiOkResponse({ type: JoinedCompanyDto })
  @ApiNotFoundResponse({ description: 'invite_not_found' })
  @ApiConflictResponse({ description: 'already_member' })
  @ApiGoneResponse({
    description: 'invite_expired, invite_revoked, invite_declined or invite_accepted',
  })
  accept(@Body() body: AnswerInvitationDto): Promise<JoinedCompanyDto> {
    return this.invites.accept(body);
  }

  @Post('me/invitations/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Authenticated()
  @ApiOperation({ summary: 'Turn an invite down; its seat is free again (audited)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'invite_not_found' })
  decline(@Body() body: AnswerInvitationDto): Promise<void> {
    return this.invites.decline(body);
  }
}
