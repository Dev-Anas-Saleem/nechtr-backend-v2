import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { ClientLinkDto } from '../client-links/client-links.dto.js';
import { ProposalSendService } from './proposal-send.service.js';
import { ProposalSigningService } from './proposal-signing.service.js';
import {
  CreateProposalDto,
  CreateProposalOptionDto,
  ProposalDto,
  ProposalSentDto,
  ProposalSignatureDto,
  SendProposalDto,
  UpdateProposalDto,
  UpdateProposalOptionDto,
} from './proposals.dto.js';
import { ProposalsService } from './proposals.service.js';

@ApiTags('proposals')
@Controller({ version: '1' })
export class ProposalsController {
  constructor(
    private readonly proposals: ProposalsService,
    private readonly sender: ProposalSendService,
    private readonly signing: ProposalSigningService,
  ) {}

  @Post('projects/:projectId/proposals')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('proposal.edit')
  @ApiOperation({
    summary: 'Start a proposal for a project, optionally with its options (audited)',
    description:
      'Good, better, best: up to 4 options, each priced from a BOM of the project (or a cost typed in), labor hours and a discount, with the company pricing settings. Drafts show live prices.',
  })
  @ApiCreatedResponse({ type: ProposalDto })
  @ApiNotFoundResponse({ description: 'project_not_found, bom_not_found' })
  @ApiUnprocessableEntityResponse({ description: 'recommended_option_invalid' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateProposalDto,
  ): Promise<ProposalDto> {
    return this.proposals.create(projectId, body);
  }

  @Get('projects/:projectId/proposals')
  @RequirePermissions('proposal.read')
  @ApiOperation({ summary: "A project's proposals, newest first" })
  @ApiOkResponse({ type: [ProposalDto] })
  list(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<ProposalDto[]> {
    return this.proposals.listForProject(projectId);
  }

  @Get('proposals/:proposalId')
  @RequirePermissions('proposal.read')
  @ApiOperation({ summary: 'One proposal with its options and their prices' })
  @ApiOkResponse({ type: ProposalDto })
  @ApiNotFoundResponse({ description: 'proposal_not_found' })
  get(@Param('proposalId', new ParseUUIDPipe()) proposalId: string): Promise<ProposalDto> {
    return this.proposals.get(proposalId);
  }

  @Patch('proposals/:proposalId')
  @RequirePermissions('proposal.edit')
  @ApiOperation({ summary: 'Change a draft (audited). Send null to clear intro or terms.' })
  @ApiOkResponse({ type: ProposalDto })
  @ApiConflictResponse({ description: 'version_conflict, proposal_not_draft' })
  update(
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() body: UpdateProposalDto,
  ): Promise<ProposalDto> {
    return this.proposals.update(proposalId, body);
  }

  @Delete('proposals/:proposalId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('proposal.edit')
  @ApiOperation({ summary: 'Delete a draft (audited). Sent proposals are withdrawn instead.' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'proposal_not_draft' })
  async remove(@Param('proposalId', new ParseUUIDPipe()) proposalId: string): Promise<void> {
    await this.proposals.remove(proposalId);
  }

  @Post('proposals/:proposalId/options')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('proposal.edit')
  @ApiOperation({ summary: 'Add an option to a draft (audited)' })
  @ApiCreatedResponse({ type: ProposalDto })
  @ApiConflictResponse({ description: 'proposal_not_draft, too_many_options' })
  addOption(
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() body: CreateProposalOptionDto,
  ): Promise<ProposalDto> {
    return this.proposals.addOption(proposalId, body);
  }

  @Patch('proposals/:proposalId/options/:optionId')
  @RequirePermissions('proposal.edit')
  @ApiOperation({ summary: 'Change or move an option of a draft (audited)' })
  @ApiOkResponse({ type: ProposalDto })
  @ApiConflictResponse({ description: 'version_conflict, proposal_not_draft' })
  updateOption(
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Param('optionId', new ParseUUIDPipe()) optionId: string,
    @Body() body: UpdateProposalOptionDto,
  ): Promise<ProposalDto> {
    return this.proposals.updateOption(proposalId, optionId, body);
  }

  @Delete('proposals/:proposalId/options/:optionId')
  @RequirePermissions('proposal.edit')
  @ApiOperation({ summary: 'Remove an option from a draft (audited)' })
  @ApiOkResponse({ type: ProposalDto })
  @ApiConflictResponse({ description: 'proposal_not_draft' })
  removeOption(
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Param('optionId', new ParseUUIDPipe()) optionId: string,
  ): Promise<ProposalDto> {
    return this.proposals.removeOption(proposalId, optionId);
  }

  @Post('proposals/:proposalId/revise')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('proposal.edit')
  @ApiOperation({
    summary: 'Copy a sent, declined or withdrawn proposal into a new draft (audited)',
    description: 'A sent proposal is withdrawn in the same step, so the client cannot sign it.',
  })
  @ApiCreatedResponse({ type: ProposalDto })
  @ApiConflictResponse({ description: 'proposal_is_draft, proposal_signed' })
  revise(@Param('proposalId', new ParseUUIDPipe()) proposalId: string): Promise<ProposalDto> {
    return this.proposals.revise(proposalId);
  }

  @Post('proposals/:proposalId/send')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('proposal.send')
  @ApiOperation({
    summary: 'Send a proposal to the client to review and sign (audited)',
    description:
      'The first send freezes the proposal (items, prices, pricing settings), starts its PDF and moves the project to proposed. Sending again makes a new link to the same proposal. Channel "link" only makes the link, for a QR code at the kitchen table.',
  })
  @ApiCreatedResponse({ type: ProposalSentDto })
  @ApiConflictResponse({ description: 'proposal_not_sendable' })
  @ApiUnprocessableEntityResponse({
    description:
      'proposal_has_no_options, option_unpriced, option_has_unpriced_lines, recipient_missing, invalid_email, invalid_phone',
  })
  send(
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
    @Body() body: SendProposalDto,
  ): Promise<ProposalSentDto> {
    return this.sender.send(proposalId, body);
  }

  @Get('proposals/:proposalId/links')
  @RequirePermissions('proposal.read')
  @ApiOperation({ summary: "A proposal's links, with how often and when the client opened them" })
  @ApiOkResponse({ type: [ClientLinkDto] })
  links(@Param('proposalId', new ParseUUIDPipe()) proposalId: string): Promise<ClientLinkDto[]> {
    return this.sender.listLinks(proposalId);
  }

  @Get('proposals/:proposalId/signature')
  @RequirePermissions('proposal.read')
  @ApiOperation({
    summary:
      'The signature on a signed proposal: who, which option, the exact PDF, when, from where',
  })
  @ApiOkResponse({ type: ProposalSignatureDto })
  @ApiNotFoundResponse({ description: 'proposal_not_found, signature_not_found' })
  signature(
    @Param('proposalId', new ParseUUIDPipe()) proposalId: string,
  ): Promise<ProposalSignatureDto> {
    return this.signing.signature(proposalId);
  }

  @Post('proposals/:proposalId/withdraw')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('proposal.send')
  @ApiOperation({ summary: 'Take back a sent proposal: its links stop working (audited)' })
  @ApiOkResponse({ type: ProposalDto })
  @ApiConflictResponse({ description: 'proposal_not_sent' })
  withdraw(@Param('proposalId', new ParseUUIDPipe()) proposalId: string): Promise<ProposalDto> {
    return this.proposals.withdraw(proposalId);
  }
}
