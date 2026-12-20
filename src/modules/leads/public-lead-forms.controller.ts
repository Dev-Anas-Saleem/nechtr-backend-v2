import { Body, Controller, HttpStatus, Inject, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiSeeOtherResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public } from '../authz/decorators.js';
import { escapeHtml } from '../client-links/compose-message.js';
import { PublicLinksController } from '../client-links/public-links.controller.js';
import { PublicLeadFormDto, PublicLeadReceivedDto } from './leads.dto.js';
import { LeadsService } from './leads.service.js';

/**
 * Where a contractor's website form (or the Nechtr website) sends a lead. No sign-in: the form
 * key in the address picks the company. Rate limited per IP address and per form.
 */
@ApiTags('public')
@Controller({ path: 'public/lead-forms', version: '1' })
export class PublicLeadFormsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Post(':formKey')
  @Public()
  @ApiOperation({
    summary: 'Send a lead from a website form',
    description:
      'Takes JSON or a plain HTML form post. A browser form post is sent on to the thank-you page (303); other callers get 202. Needs an email or a phone number.',
  })
  @ApiAcceptedResponse({ type: PublicLeadReceivedDto })
  @ApiSeeOtherResponse({ description: 'Browser form post: on to the thank-you page' })
  @ApiNotFoundResponse({ description: 'lead_form_not_found: wrong, rotated or turned-off form' })
  @ApiUnprocessableEntityResponse({ description: 'contact_required, validation_failed' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async submit(
    @Param('formKey') formKey: string,
    @Body() body: PublicLeadFormDto,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await PublicLinksController.limit(this.limiter, this.env, req);
    await this.limiter.hit(`lead-form:${formKey}`, this.env.LEAD_FORM_RATE_LIMIT_PER_MINUTE);

    const { thankYouUrl } = await this.leads.receiveFormPost(formKey, body, {
      ipAddress: req.ip ?? null,
    });

    if (req.is('application/x-www-form-urlencoded') && req.accepts(['json', 'html']) === 'html') {
      if (thankYouUrl) {
        res.redirect(HttpStatus.SEE_OTHER, thankYouUrl);

        return;
      }

      res.status(HttpStatus.OK).type('html').send(thankYouPage());

      return;
    }

    res.status(HttpStatus.ACCEPTED).json({ received: true } satisfies PublicLeadReceivedDto);
  }
}

function thankYouPage(): string {
  const words = 'Thank you! We got your message and will be in touch soon.';

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Thank you</title></head><body style="font-family:Helvetica,Arial,sans-serif;max-width:480px;margin:64px auto;padding:0 24px;color:#1f1f24"><p>${escapeHtml(words)}</p></body></html>`;
}
