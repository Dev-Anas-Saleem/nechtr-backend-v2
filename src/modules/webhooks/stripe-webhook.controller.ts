import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../authz/decorators.js';
import { StripeWebhookService, type WebhookReceipt } from './stripe-webhook.service.js';

/**
 * Where Stripe sends events, for Nechtr's own account and for connected accounts. No sign-in:
 * the Stripe-Signature header, checked against the endpoint secrets, proves it is Stripe.
 */
@ApiExcludeController()
@Controller({ path: 'webhooks', version: '1' })
export class StripeWebhookController {
  constructor(private readonly webhooks: StripeWebhookService) {}

  @Post('stripe')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiBadRequestResponse({ description: 'invalid_signature' })
  receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ): Promise<WebhookReceipt> {
    return this.webhooks.receive(req.rawBody, signature);
  }
}
