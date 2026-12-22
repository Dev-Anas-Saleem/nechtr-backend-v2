import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequestContext } from '../../common/request-context.js';
import { Authenticated, RequirePlatformRoles } from '../authz/decorators.js';
import { AccountDeletionService } from './account-deletion.service.js';
import {
  AccountDeletedDto,
  AccountDeletionPreviewDto,
  CompanyClosureDto,
  DeleteAccountDto,
  RestoreCompanyDto,
} from './accounts.dto.js';
import { CompanyClosuresService } from './company-closures.service.js';

/** Deleting your own account from inside the app. Needs no company: it is about the person. */
@ApiTags('identity')
@Controller({ path: 'me/deletion', version: '1' })
export class AccountDeletionController {
  constructor(
    private readonly deletions: AccountDeletionService,
    private readonly context: RequestContext,
  ) {}

  @Get()
  @Authenticated()
  @ApiOperation({
    summary: 'What deleting your account would do: show it before asking to confirm',
  })
  @ApiOkResponse({ type: AccountDeletionPreviewDto })
  preview(): Promise<AccountDeletionPreviewDto> {
    return this.deletions.preview(this.context.requireActor().userId);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @ApiOperation({
    summary: 'Delete your account, now and for good',
    description:
      'If the person signed in with Apple, first call revokeTokenWithAuthorizationCode in the Firebase SDK, which Apple requires. Then call this and sign out. A confirmation email follows.',
  })
  @ApiOkResponse({ type: AccountDeletedDto })
  @ApiConflictResponse({
    description:
      'company_decision_required: you are the last owner of `companies`; hand each over or close it',
  })
  @ApiUnprocessableEntityResponse({ description: 'invalid_company_decision, validation_failed' })
  delete(@Body() body: DeleteAccountDto): Promise<AccountDeletedDto> {
    const { userId, verifiedEmail } = this.context.requireActor();

    return this.deletions.delete(userId, 'app', verifiedEmail, body.companies);
  }
}

/** Nechtr staff: companies whose last owner left, until they are erased. */
@ApiTags('admin')
@Controller({ path: 'admin/company-closures', version: '1' })
export class CompanyClosuresController {
  constructor(private readonly closures: CompanyClosuresService) {}

  @Get()
  @RequirePlatformRoles('super_admin', 'support')
  @ApiOperation({ summary: 'Admin: closed companies that can still be restored' })
  @ApiOkResponse({ type: [CompanyClosureDto] })
  list(): Promise<CompanyClosureDto[]> {
    return this.closures.list();
  }

  @Post(':companyId/restore')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePlatformRoles('super_admin')
  @ApiOperation({ summary: 'Admin: reopen a closed company for a new owner, with all its data' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description: 'company_closure_not_found (not closed, or already erased), user_not_found',
  })
  restore(
    @Param('companyId', new ParseUUIDPipe()) companyId: string,
    @Body() body: RestoreCompanyDto,
  ): Promise<void> {
    return this.closures.restore(companyId, body.ownerUserId);
  }
}
