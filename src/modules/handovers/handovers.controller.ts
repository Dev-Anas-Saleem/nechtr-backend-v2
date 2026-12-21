import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';

import { RequirePermissions } from '../authz/decorators.js';
import {
  CreateHandoverDto,
  CreatePunchItemDto,
  HandoverDto,
  ScheduleWalkthroughDto,
  SetAimingDto,
  SignHandoverDto,
  UpdateHandoverDto,
  UpdatePunchItemDto,
} from './handovers.dto.js';
import { HandoversService } from './handovers.service.js';

const HANDOVER_ID = 'handoverId';
const NOT_ON_CREW = 'not_on_crew: installers work only the handovers of jobs they crewed';

@ApiTags('handovers')
@Controller({ version: '1' })
export class HandoversController {
  constructor(private readonly handovers: HandoversService) {}

  @Post('projects/:projectId/handover')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.manage')
  @ApiOperation({ summary: "Start the project's handover (after its install job is made)" })
  @ApiCreatedResponse({ type: HandoverDto })
  @ApiNotFoundResponse({ description: 'project_not_found' })
  @ApiConflictResponse({ description: 'handover_exists, install_job_required, id_conflict' })
  create(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() body: CreateHandoverDto,
  ): Promise<HandoverDto> {
    return this.handovers.create(projectId, body);
  }

  @Get('projects/:projectId/handover')
  @RequirePermissions('install.read')
  @ApiOperation({ summary: "The project's handover" })
  @ApiOkResponse({ type: HandoverDto })
  @ApiNotFoundResponse({ description: 'handover_not_found' })
  @ApiForbiddenResponse({ description: NOT_ON_CREW })
  getForProject(@Param('projectId', new ParseUUIDPipe()) projectId: string): Promise<HandoverDto> {
    return this.handovers.getForProject(projectId);
  }

  @Get(`handovers/:${HANDOVER_ID}`)
  @RequirePermissions('install.read')
  @ApiOperation({
    summary: 'A handover: walkthroughs, fixtures with their aiming, punch list, sign-off',
  })
  @ApiOkResponse({ type: HandoverDto })
  @ApiNotFoundResponse({ description: 'handover_not_found' })
  @ApiForbiddenResponse({ description: NOT_ON_CREW })
  get(@Param(HANDOVER_ID, new ParseUUIDPipe()) id: string): Promise<HandoverDto> {
    return this.handovers.get(id);
  }

  @Patch(`handovers/:${HANDOVER_ID}`)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Set the timer and zone settings, or notes' })
  @ApiOkResponse({ type: HandoverDto })
  @ApiConflictResponse({ description: 'version_conflict, handover_completed' })
  update(
    @Param(HANDOVER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateHandoverDto,
  ): Promise<HandoverDto> {
    return this.handovers.update(id, body);
  }

  @Post(`handovers/:${HANDOVER_ID}/walkthrough`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.manage', 'schedule.edit')
  @ApiOperation({
    summary: 'Book the night walkthrough with the client',
    description: 'An appointment of type walkthrough on the project; the install crew by default.',
  })
  @ApiCreatedResponse({ type: HandoverDto })
  @ApiConflictResponse({ description: 'schedule_conflict, handover_completed' })
  scheduleWalkthrough(
    @Param(HANDOVER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: ScheduleWalkthroughDto,
  ): Promise<HandoverDto> {
    return this.handovers.scheduleWalkthrough(id, body);
  }

  @Put(`handovers/:${HANDOVER_ID}/aiming/:planFixtureId`)
  @RequirePermissions('install.work')
  @ApiOperation({
    summary: 'Log how a fixture was aimed and set at the walkthrough',
    description:
      'Fields left out keep their value. The direction is written to the lighting plan too.',
  })
  @ApiOkResponse({ type: HandoverDto })
  @ApiNotFoundResponse({ description: 'plan_fixture_not_found' })
  @ApiConflictResponse({ description: 'handover_completed' })
  setAiming(
    @Param(HANDOVER_ID, new ParseUUIDPipe()) id: string,
    @Param('planFixtureId', new ParseUUIDPipe()) planFixtureId: string,
    @Body() body: SetAimingDto,
  ): Promise<HandoverDto> {
    return this.handovers.setAiming(id, planFixtureId, body);
  }

  @Post(`handovers/:${HANDOVER_ID}/punch-items`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Add a punch item (a small fix found at the walkthrough)' })
  @ApiCreatedResponse({ type: HandoverDto })
  @ApiConflictResponse({ description: 'handover_completed, id_conflict' })
  addPunchItem(
    @Param(HANDOVER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreatePunchItemDto,
  ): Promise<HandoverDto> {
    return this.handovers.addPunchItem(id, body);
  }

  @Patch(`handovers/:${HANDOVER_ID}/punch-items/:itemId`)
  @RequirePermissions('install.work')
  @ApiOperation({ summary: 'Tick a punch item done, or open it again (also after sign-off)' })
  @ApiOkResponse({ type: HandoverDto })
  @ApiNotFoundResponse({ description: 'punch_item_not_found' })
  updatePunchItem(
    @Param(HANDOVER_ID, new ParseUUIDPipe()) id: string,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Body() body: UpdatePunchItemDto,
  ): Promise<HandoverDto> {
    return this.handovers.updatePunchItem(id, itemId, body);
  }

  @Post(`handovers/:${HANDOVER_ID}/sign`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('install.work')
  @ApiOperation({
    summary: "The client's sign-off, on the crew's device",
    description:
      'Needs the install completed and no open punch items (or acceptOpenItems). Makes the handover pack, moves the project to handed_over and drafts the final invoice.',
  })
  @ApiOkResponse({ type: HandoverDto })
  @ApiConflictResponse({
    description: 'install_not_completed, punch_items_open, handover_completed',
  })
  @ApiUnprocessableEntityResponse({ description: 'consent_required, signature_invalid' })
  sign(
    @Param(HANDOVER_ID, new ParseUUIDPipe()) id: string,
    @Body() body: SignHandoverDto,
    @Req() req: Request,
  ): Promise<HandoverDto> {
    return this.handovers.sign(id, body, {
      ipAddress: req.ip ?? null,
      userAgent: req.get('user-agent') ?? null,
    });
  }
}
