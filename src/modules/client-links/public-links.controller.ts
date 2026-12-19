import { Controller, Get, Inject, Param, Req, Res } from '@nestjs/common';
import {
  ApiFoundResponse,
  ApiGoneResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public } from '../authz/decorators.js';
import { PublicLinkDto } from './client-links.dto.js';
import { ClientLinksService } from './client-links.service.js';

/**
 * What a homeowner's link opens. No sign-in: the signed token is the key. Rate limited per IP
 * address; every first view is audited.
 */
@ApiTags('public')
@Controller({ path: 'public/links', version: '1' })
export class PublicLinksController {
  constructor(
    private readonly links: ClientLinksService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get(':token')
  @Public()
  @ApiOperation({
    summary: 'Open a client link',
    description:
      'A browser (Accept: text/html) is sent straight to the PDF. Other callers, such as the web client page, get JSON.',
  })
  @ApiOkResponse({ type: PublicLinkDto })
  @ApiFoundResponse({ description: 'Redirect to the PDF, for browsers' })
  @ApiNotFoundResponse({ description: 'client_link_not_found' })
  @ApiGoneResponse({ description: 'link_expired, link_revoked or link_target_gone' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async open(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const view = await this.view(token, req);

    if (req.accepts(['json', 'html']) === 'html' && view.document) {
      res.redirect(302, view.document.downloadUrl);

      return;
    }

    res.json(view);
  }

  @Get(':token/document')
  @Public()
  @ApiOperation({ summary: "Download the link's PDF (redirect to a short-lived URL)" })
  @ApiFoundResponse({ description: 'Redirect to the PDF' })
  @ApiGoneResponse({ description: 'link_expired, link_revoked or link_target_gone' })
  async document(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const view = await this.view(token, req);

    if (!view.document) {
      throw AppError.conflict('document_not_ready', 'The PDF is still being made. Try again soon.');
    }

    res.redirect(302, view.document.downloadUrl);
  }

  /** For public routes in other modules: the per-IP limit every public call counts against. */
  static async limit(limiter: RateLimiter, env: Env, req: Request): Promise<void> {
    await limiter.hit(`public:${req.ip ?? 'unknown'}`, env.PUBLIC_RATE_LIMIT_PER_MINUTE);
  }

  private async view(token: string, req: Request): Promise<PublicLinkDto> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    return this.links.open(token);
  }
}
