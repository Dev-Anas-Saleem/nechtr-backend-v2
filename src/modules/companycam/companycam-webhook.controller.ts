import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';

import { Public } from '../authz/decorators.js';
import {
  CompanyCamWebhookService,
  type CompanyCamWebhookReceipt,
} from './companycam-webhook.service.js';

/**
 * Where CompanyCam reports new photos, one address per connection. No sign-in: the
 * X-CompanyCam-Signature header proves it is CompanyCam. It expects exactly 200.
 */
@ApiExcludeController()
@Controller({ path: 'webhooks/companycam', version: '1' })
export class CompanyCamWebhookController {
  constructor(private readonly webhooks: CompanyCamWebhookService) {}

  @Post(':connectionId')
  @Public()
  @HttpCode(HttpStatus.OK)
  receive(
    @Param('connectionId', new ParseUUIDPipe()) connectionId: string,
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-companycam-signature') signature?: string,
  ): Promise<CompanyCamWebhookReceipt> {
    return this.webhooks.receive(connectionId, req.rawBody, signature);
  }
}
