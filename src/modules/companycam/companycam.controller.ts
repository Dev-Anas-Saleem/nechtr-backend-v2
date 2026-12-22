import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadGatewayResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import { CompanyCamConnectionsService } from './companycam-connections.service.js';
import { CompanyCamLinksService } from './companycam-links.service.js';
import {
  CompanyCamAuthorizeDto,
  CompanyCamLinkDto,
  CompanyCamProjectPageDto,
  CompanyCamProjectQueryDto,
  CompanyCamStatusDto,
  CompleteCompanyCamDto,
  LinkCompanyCamProjectDto,
} from './companycam.dto.js';

const NOT_CONNECTED = 'companycam_not_connected or companycam_needs_reconnect';

@ApiTags('companycam')
@Controller({ version: '1' })
export class CompanyCamController {
  constructor(
    private readonly connections: CompanyCamConnectionsService,
    private readonly links: CompanyCamLinksService,
  ) {}

  // ---- The company's account ----

  @Get('integrations/companycam')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'Whether a CompanyCam account is connected' })
  @ApiOkResponse({ type: CompanyCamStatusDto })
  status(): Promise<CompanyCamStatusDto> {
    return this.connections.status();
  }

  @Post('integrations/companycam/connect')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Start connecting: the CompanyCam page to approve access on' })
  @ApiOkResponse({ type: CompanyCamAuthorizeDto })
  @ApiServiceUnavailableResponse({ description: 'companycam_not_configured' })
  connect(): CompanyCamAuthorizeDto {
    return this.connections.start();
  }

  @Post('integrations/companycam/complete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({
    summary: 'Finish connecting with the code CompanyCam sent back (audited)',
    description:
      'Must be the same signed-in user who started, within 15 minutes. Connecting a different CompanyCam account removes the project links of the old one.',
  })
  @ApiOkResponse({ type: CompanyCamStatusDto })
  @ApiBadRequestResponse({ description: 'invalid_state or companycam_code_rejected' })
  @ApiBadGatewayResponse({ description: 'companycam_unavailable' })
  complete(@Body() body: CompleteCompanyCamDto): Promise<CompanyCamStatusDto> {
    return this.connections.complete(body.code, body.state);
  }

  @Delete('integrations/companycam')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.settings.edit')
  @ApiOperation({ summary: 'Disconnect the account; photos already brought in stay (audited)' })
  @ApiNoContentResponse()
  disconnect(): Promise<void> {
    return this.connections.disconnect();
  }

  @Get('integrations/companycam/projects')
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: "Search the CompanyCam account's projects, to pick one to link" })
  @ApiOkResponse({ type: CompanyCamProjectPageDto })
  @ApiConflictResponse({ description: NOT_CONNECTED })
  @ApiBadGatewayResponse({ description: 'companycam_unavailable' })
  searchProjects(@Query() query: CompanyCamProjectQueryDto): Promise<CompanyCamProjectPageDto> {
    return this.links.searchProjects(query);
  }

  // ---- A project's link ----

  @Get('projects/:projectId/companycam')
  @RequirePermissions('project.read')
  @ApiOperation({ summary: 'The CompanyCam project linked to this one, and how its sync is going' })
  @ApiOkResponse({ type: CompanyCamLinkDto })
  @ApiNotFoundResponse({ description: 'project_not_found or companycam_link_not_found' })
  getLink(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<CompanyCamLinkDto> {
    return this.links.get(projectId);
  }

  @Put('projects/:projectId/companycam')
  @RequirePermissions('project.edit')
  @ApiOperation({
    summary: 'Link a CompanyCam project and bring its photos in (audited)',
    description:
      "The photos become site photos in the project's media, ready to use on a scene. Sending it again changes the link.",
  })
  @ApiOkResponse({ type: CompanyCamLinkDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  @ApiConflictResponse({ description: NOT_CONNECTED })
  @ApiUnprocessableEntityResponse({ description: 'companycam_project_not_found' })
  link(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: LinkCompanyCamProjectDto,
  ): Promise<CompanyCamLinkDto> {
    return this.links.link(projectId, body);
  }

  @Delete('projects/:projectId/companycam')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Stop the sync; photos already in the project stay (audited)' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'project_not_found or companycam_link_not_found' })
  unlink(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<void> {
    return this.links.unlink(projectId);
  }

  @Post('projects/:projectId/companycam/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('project.edit')
  @ApiOperation({ summary: 'Look for new photos now (audited)' })
  @ApiAcceptedResponse({ type: CompanyCamLinkDto })
  @ApiNotFoundResponse({ description: 'project_not_found or companycam_link_not_found' })
  @ApiConflictResponse({ description: NOT_CONNECTED })
  sync(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<CompanyCamLinkDto> {
    return this.links.sync(projectId);
  }
}
