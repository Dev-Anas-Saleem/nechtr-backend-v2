import { randomBytes } from 'node:crypto';

import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { isEmail } from 'class-validator';
import type { Request, Response } from 'express';

import { AppError } from '../../common/errors/app-error.js';
import { RateLimiter } from '../../common/rate-limiter.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { Public } from '../authz/decorators.js';
import { PublicLinksController } from '../client-links/public-links.controller.js';
import type { CompanyDecisionDto } from './accounts.dto.js';
import {
  DECISION_FIELD,
  renderConfirmPage,
  renderNotePage,
  renderStartPage,
} from './deletion-page.js';
import { companyDeletedWords, DELETED_NOW, KEPT } from './deletion-words.js';
import { WebAccountDeletionService } from './web-account-deletion.service.js';

const LINKS_PER_ADDRESS_PER_HOUR = 3;

/**
 * Deleting an account without the app. Google Play asks for a web address that explains it and
 * takes the request; this is that address, plain HTML with no script. The person proves the
 * account is theirs by opening a link sent to its email address.
 */
@ApiTags('public')
@ApiProduces('text/html')
@Controller({ path: 'public/account-deletion', version: '1' })
export class PublicAccountDeletionController {
  private readonly logger = new Logger(PublicAccountDeletionController.name);

  constructor(
    private readonly deletions: WebAccountDeletionService,
    private readonly limiter: RateLimiter,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Web page: how to delete your account, and a form to ask for it' })
  @ApiOkResponse({ description: 'The page (HTML). Give this address to Google Play.' })
  start(@Res() res: Response): void {
    this.send(res, HttpStatus.OK, (nonce) =>
      renderStartPage({
        deleted: [...DELETED_NOW, companyDeletedWords(this.env.COMPANY_ERASE_AFTER_DAYS)],
        kept: KEPT,
        supportEmail: this.env.SUPPORT_EMAIL,
        nonce,
      }),
    );
  }

  @Post()
  @Public()
  @ApiOperation({ summary: 'Web form: email a deletion link to the address, if it has an account' })
  @ApiOkResponse({ description: 'The same page whether or not there is an account (HTML)' })
  @ApiTooManyRequestsResponse({ description: 'rate_limited' })
  async request(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await PublicLinksController.limit(this.limiter, this.env, req);

    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';

    if (!isEmail(email)) {
      this.note(
        res,
        HttpStatus.UNPROCESSABLE_ENTITY,
        'Check the email address',
        'That email address does not look right. Go back and try again.',
      );

      return;
    }

    await this.limiter.hit(`account-deletion:${email}`, LINKS_PER_ADDRESS_PER_HOUR, 3600);
    // Not awaited: how long the answer takes must not tell whether the address has an account.
    void this.deletions
      .sendLinks(email)
      .catch((error: unknown) => this.logger.error({ err: error }, 'Deletion link not sent'));

    this.note(
      res,
      HttpStatus.OK,
      'Check your email',
      'If there is a Nechtr account with that address, we sent it a link to confirm. The link works for one hour. Look in your spam folder if you can’t find it.',
    );
  }

  @Get(':token')
  @Public()
  @ApiOperation({ summary: 'Web page the emailed link opens: what will happen, and the button' })
  async review(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await PublicLinksController.limit(this.limiter, this.env, req);
    await this.orLinkGone(res, async () => {
      const preview = await this.deletions.preview(token);

      this.send(res, HttpStatus.OK, (nonce) =>
        renderConfirmPage({ preview, problem: null, nonce }),
      );
    });
  }

  @Post(':token')
  @Public()
  @ApiOperation({ summary: 'Web form: delete the account' })
  async confirm(
    @Param('token') token: string,
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    await PublicLinksController.limit(this.limiter, this.env, req);
    await this.orLinkGone(res, async () => {
      try {
        await this.deletions.delete(token, decisionsIn(body ?? {}));
      } catch (error) {
        if (!(error instanceof AppError && DECISION_PROBLEMS.has(error.code))) {
          throw error;
        }

        // The team changed since the page was opened: show the choices as they are now.
        const preview = await this.deletions.preview(token);

        this.send(res, error.getStatus(), (nonce) =>
          renderConfirmPage({ preview, problem: `${error.message}.`.replace('..', '.'), nonce }),
        );

        return;
      }

      this.note(
        res,
        HttpStatus.OK,
        'Your account is deleted',
        'We’ll email you a confirmation in a few minutes, when your sign-in is removed too. You can delete the Nechtr app from your devices.',
      );
    });
  }

  private async orLinkGone(res: Response, run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      if (!(error instanceof AppError && LINK_PROBLEMS.has(error.code))) {
        throw error;
      }

      this.note(
        res,
        HttpStatus.GONE,
        'This link no longer works',
        'It has expired, or the account is already deleted. You can ask for a new link on the account deletion page.',
      );
    }
  }

  private note(res: Response, status: number, title: string, words: string): void {
    this.send(res, status, (nonce) => renderNotePage(title, words, nonce));
  }

  private send(res: Response, status: number, render: (nonce: string) => string): void {
    const nonce = randomBytes(16).toString('base64');

    res
      .status(status)
      .set({
        'Content-Security-Policy': [
          "default-src 'none'",
          `style-src 'nonce-${nonce}'`,
          "form-action 'self'",
          "base-uri 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      })
      .type('html')
      .send(render(nonce));
  }
}

const LINK_PROBLEMS = new Set(['deletion_link_invalid', 'account_deleted']);
const DECISION_PROBLEMS = new Set(['company_decision_required', 'invalid_company_decision']);

/** Reads `company.<id>` fields (`close` or `transfer:<user id>`); anything else is ignored. */
function decisionsIn(body: Record<string, unknown>): CompanyDecisionDto[] {
  const decisions: CompanyDecisionDto[] = [];

  for (const [field, value] of Object.entries(body)) {
    if (!field.startsWith(DECISION_FIELD) || typeof value !== 'string') {
      continue;
    }

    const companyId = field.slice(DECISION_FIELD.length);

    if (value === 'close') {
      decisions.push({ companyId, action: 'close' });
    } else if (value.startsWith('transfer:')) {
      decisions.push({
        companyId,
        action: 'transfer',
        newOwnerUserId: value.slice('transfer:'.length),
      });
    }
  }

  return decisions;
}
