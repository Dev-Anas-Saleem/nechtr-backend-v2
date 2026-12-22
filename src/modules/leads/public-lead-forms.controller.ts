import { randomBytes } from 'node:crypto';

import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiSeeOtherResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public } from '../authz/decorators.js';
import { PublicLinksController } from '../client-links/public-links.controller.js';
import { EMBED_SCRIPT } from './lead-form-embed.js';
import { cleanPageUrl, renderLeadFormPage, renderMessagePage } from './lead-form-page.js';
import { LeadSourcesService } from './lead-sources.service.js';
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
    private readonly sources: LeadSourcesService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get(':formKey')
  @Public()
  @ApiOperation({
    summary: 'The ready-made form as a web page',
    description:
      "In the company's name, logo and form settings. Share it as a link or QR code, or let embed.js show it inside a website.",
  })
  @ApiQuery({ name: 'page', required: false, description: 'Web page the form is embedded in' })
  @ApiProduces('text/html')
  @ApiOkResponse({ description: 'The form (HTML)' })
  @ApiNotFoundResponse({ description: 'A page saying the form is no longer in use (HTML)' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async page(
    @Param('formKey') formKey: string,
    @Query('page') page: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    try {
      const form = await this.sources.formPage(formKey);

      sendPage(
        res,
        HttpStatus.OK,
        (nonce) => renderLeadFormPage({ ...form, pageUrl: cleanPageUrl(page), nonce }),
        form,
      );
    } catch (error) {
      if (!(error instanceof AppError && error.getStatus() === 404)) {
        throw error;
      }

      sendPage(res, HttpStatus.NOT_FOUND, (nonce) =>
        renderMessagePage(
          'Form not available',
          'This form is no longer in use. Please contact the company another way.',
          nonce,
        ),
      );
    }
  }

  @Get(':formKey/embed.js')
  @Public()
  @ApiOperation({ summary: 'Script that shows the form where its tag is pasted in a website' })
  @ApiProduces('text/javascript')
  @ApiOkResponse({ description: 'JavaScript, the same for every form' })
  embed(@Res() res: Response): void {
    res
      .set({
        'Cache-Control': 'public, max-age=3600',
        // Helmet's same-origin default would stop other websites from loading it.
        'Cross-Origin-Resource-Policy': 'cross-origin',
      })
      .type('text/javascript')
      .send(EMBED_SCRIPT);
  }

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

    const fromBrowser =
      Boolean(req.is('application/x-www-form-urlencoded')) &&
      req.accepts(['json', 'html']) === 'html';

    try {
      const { thankYouUrl } = await this.leads.receiveFormPost(formKey, body, {
        ipAddress: req.ip ?? null,
      });

      if (!fromBrowser) {
        res.status(HttpStatus.ACCEPTED).json({ received: true } satisfies PublicLeadReceivedDto);
      } else if (thankYouUrl) {
        res.redirect(HttpStatus.SEE_OTHER, thankYouUrl);
      } else {
        sendPage(res, HttpStatus.OK, (nonce) =>
          renderMessagePage(
            'Thank you',
            'Thank you! We got your message and will be in touch soon.',
            nonce,
          ),
        );
      }
    } catch (error) {
      if (!(fromBrowser && error instanceof AppError && error.code === 'contact_required')) {
        throw error;
      }

      // A person is looking at this, so words instead of a problem document.
      sendPage(res, error.getStatus(), (nonce) =>
        renderMessagePage('One more thing', `${error.message}. Go back to add it.`, nonce),
      );
    }
  }
}

/**
 * Sends a page that any website may show in a frame, and that can run only its own script. The
 * thank-you page is allowed as a form target because browsers apply form-action to redirects.
 */
function sendPage(
  res: Response,
  status: number,
  render: (nonce: string) => string,
  form: { logoUrl: string | null; thankYouUrl: string | null } = {
    logoUrl: null,
    thankYouUrl: null,
  },
): void {
  const nonce = randomBytes(16).toString('base64');
  const origin = (url: string | null) =>
    url && URL.canParse(url) ? ` ${new URL(url).origin}` : '';

  res.removeHeader('X-Frame-Options');
  res
    .status(status)
    .set({
      'Content-Security-Policy': [
        "default-src 'none'",
        `style-src 'nonce-${nonce}'`,
        `script-src 'nonce-${nonce}'`,
        `img-src 'self'${origin(form.logoUrl)}`,
        "connect-src 'self'",
        `form-action 'self'${origin(form.thankYouUrl)}`,
        "base-uri 'none'",
        'frame-ancestors *',
      ].join('; '),
      // The logo address in it expires.
      'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    })
    .type('html')
    .send(render(nonce));
}
