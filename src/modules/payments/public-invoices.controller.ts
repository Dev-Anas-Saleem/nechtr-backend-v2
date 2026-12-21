import { Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Req } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiGoneResponse,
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
import { Public } from '../authz/decorators.js';
import { StripeRedirectDto } from '../billing/billing.dto.js';
import { PublicLinksController } from '../client-links/public-links.controller.js';
import { PublicInvoiceDto } from './payments.dto.js';
import { PublicInvoicesService } from './public-invoices.service.js';

/**
 * The homeowner's invoice page talks to these. No sign-in: the signed token in the link is the
 * key. Rate limited per IP address like every public route.
 */
@ApiTags('public')
@Controller({ path: 'public/links', version: '1' })
export class PublicInvoicesController {
  constructor(
    private readonly invoices: PublicInvoicesService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get(':token/invoice')
  @Public()
  @ApiOperation({
    summary: 'The invoice behind a link: what is owed, and whether it can be paid online',
  })
  @ApiOkResponse({ type: PublicInvoiceDto })
  @ApiNotFoundResponse({ description: 'client_link_not_found, invoice_not_found' })
  @ApiGoneResponse({ description: 'link_expired, link_revoked' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async view(@Param('token') token: string, @Req() req: Request): Promise<PublicInvoiceDto> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    return this.invoices.view(token);
  }

  @Post(':token/invoice/checkout')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Pay what is owed: returns a Stripe Checkout page (card or bank)',
    description:
      'The payment shows on the invoice once Stripe confirms it, usually within seconds; bank payments take a few days.',
  })
  @ApiOkResponse({ type: StripeRedirectDto })
  @ApiConflictResponse({
    description: 'invoice_already_paid, invoice_not_payable, online_payment_unavailable',
  })
  async checkout(@Param('token') token: string, @Req() req: Request): Promise<StripeRedirectDto> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    return this.invoices.checkout(token);
  }
}
