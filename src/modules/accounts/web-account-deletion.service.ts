import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';

import { AppError } from '../../common/errors/app-error.js';
import { RequestContext } from '../../common/request-context.js';
import { APP_ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { DatabaseService } from '../../database/database.service.js';
import { users } from '../../database/schema/index.js';
import { EmailSender } from '../notifications/channels/email-sender.js';
import { AccountDeletionService } from './account-deletion.service.js';
import type { AccountDeletionPreviewDto, CompanyDecisionDto } from './accounts.dto.js';
import { deletionLinkEmail } from './deletion-emails.js';
import { DELETION_LINK_TTL_MS, signDeletionToken, verifyDeletionToken } from './deletion-token.js';

/** Deleting an account from the web page: the emailed link stands in for being signed in. */
@Injectable()
export class WebAccountDeletionService {
  constructor(
    private readonly db: DatabaseService,
    private readonly context: RequestContext,
    private readonly deletions: AccountDeletionService,
    private readonly email: EmailSender,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  /** Emails a link for each account with this address: one person can have several sign-ins. */
  async sendLinks(email: string): Promise<void> {
    const found = await this.db.system((tx) =>
      tx
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(and(eq(sql`lower(${users.email})`, email), isNull(users.deletedAt)))
        .limit(5),
    );

    for (const user of found) {
      const token = signDeletionToken(
        user.id,
        new Date(Date.now() + DELETION_LINK_TTL_MS),
        this.env.CLIENT_LINK_SECRET,
      );
      const url = new URL(`/v1/public/account-deletion/${token}`, this.env.PUBLIC_API_BASE_URL);

      await this.email.send({
        to: user.email!,
        fromName: 'Account support',
        replyTo: this.env.SUPPORT_EMAIL,
        ...deletionLinkEmail(url.toString(), this.env.SUPPORT_EMAIL),
      });
    }
  }

  async preview(token: string): Promise<AccountDeletionPreviewDto> {
    return this.deletions.preview(this.userOf(token));
  }

  async delete(token: string, decisions: CompanyDecisionDto[]): Promise<void> {
    const userId = this.userOf(token);

    // The link went to the account's address, so opening it proves the address is theirs.
    const { email } = await this.deletions.preview(userId);

    // So the audit log says it was this person.
    this.context.setActor({
      userId,
      firebaseUid: '',
      email,
      verifiedEmail: email,
      platformRole: null,
    });
    await this.deletions.delete(userId, 'web', email, decisions);
  }

  private userOf(token: string): string {
    const userId = verifyDeletionToken(token, this.env.CLIENT_LINK_SECRET);

    if (!userId) {
      throw new AppError(HttpStatus.GONE, 'deletion_link_invalid', 'This link no longer works');
    }

    return userId;
  }
}
