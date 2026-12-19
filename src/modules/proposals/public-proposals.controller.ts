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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public } from '../authz/decorators.js';
import { PublicLinksController } from '../client-links/public-links.controller.js';
import { ProposalSigningService } from './proposal-signing.service.js';
import { DeclineProposalDto, PublicProposalDto, SignProposalDto } from './proposals.dto.js';

/**
 * The homeowner's proposal page talks to these. No sign-in: the signed token in the link they
 * were sent is the key. Rate limited per IP address like every public route.
 */
@ApiTags('public')
@Controller({ path: 'public/links', version: '1' })
export class PublicProposalsController {
  constructor(
    private readonly signing: ProposalSigningService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get(':token/proposal')
  @Public()
  @ApiOperation({
    summary: 'The proposal behind a link: its options and prices, to choose and sign',
  })
  @ApiOkResponse({ type: PublicProposalDto })
  @ApiNotFoundResponse({ description: 'client_link_not_found, proposal_not_found' })
  @ApiGoneResponse({ description: 'link_expired, link_revoked' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async view(@Param('token') token: string, @Req() req: Request): Promise<PublicProposalDto> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    return this.signing.view(token);
  }

  @Post(':token/proposal/sign')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Choose an option and sign',
    description:
      'Records the signature with the exact PDF it applies to, the option and price, the time and the IP address. The client gets a signed copy with a signature certificate.',
  })
  @ApiOkResponse({ type: PublicProposalDto })
  @ApiConflictResponse({
    description: 'proposal_already_signed, proposal_declined, proposal_not_ready',
  })
  @ApiGoneResponse({
    description: 'proposal_expired, proposal_withdrawn, link_expired, link_revoked',
  })
  @ApiUnprocessableEntityResponse({ description: 'consent_required, signature_invalid' })
  async sign(
    @Param('token') token: string,
    @Body() body: SignProposalDto,
    @Req() req: Request,
  ): Promise<PublicProposalDto> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    return this.signing.sign(token, body, {
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    });
  }

  @Post(':token/proposal/decline')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Say no to the proposal, with an optional reason' })
  @ApiOkResponse({ type: PublicProposalDto })
  @ApiConflictResponse({ description: 'proposal_already_signed, proposal_declined' })
  @ApiGoneResponse({ description: 'proposal_expired, proposal_withdrawn' })
  async decline(
    @Param('token') token: string,
    @Body() body: DeclineProposalDto,
    @Req() req: Request,
  ): Promise<PublicProposalDto> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    return this.signing.decline(token, body);
  }
}
