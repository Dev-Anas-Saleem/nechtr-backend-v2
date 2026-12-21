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
  Query,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBadGatewayResponse,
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
import { ControllerCommandsService } from './controller-commands.service.js';
import { ControllerSchedulesService } from './controller-schedules.service.js';
import { ControllersService } from './controllers.service.js';
import {
  CommandQueryDto,
  ControllerCommandDto,
  ControllerDetailDto,
  ControllerDto,
  ControllerQueryDto,
  ControllerScheduleDto,
  ControllerZoneDto,
  ControlProviderDto,
  CreateScheduleDto,
  LinkControllerDto,
  SchedulePreviewQueryDto,
  ScheduleRunDto,
  SendCommandDto,
  UnlinkControllerDto,
  UpdateControllerDto,
  UpdateScheduleDto,
  UpdateZoneDto,
} from './controls.dto.js';
import { ControllerProviders } from './providers/controller-providers.js';

const ID = 'controllerId';

@ApiTags('smart controls')
@Controller({ version: '1' })
export class ControlsController {
  constructor(
    private readonly providers: ControllerProviders,
    private readonly controllers: ControllersService,
    private readonly commands: ControllerCommandsService,
    private readonly schedules: ControllerSchedulesService,
  ) {}

  // ---- Controllers ----

  @Get('control-providers')
  @RequirePermissions('control.read')
  @ApiOperation({ summary: 'Controller makers that can be linked here' })
  @ApiOkResponse({ type: [ControlProviderDto] })
  listProviders(): ControlProviderDto[] {
    return this.providers.list().map((provider) => ({ id: provider.id, label: provider.label }));
  }

  @Get('controllers')
  @RequirePermissions('control.read')
  @ApiOperation({ summary: "The company's controllers (filter offline ones for a call list)" })
  @ApiOkResponse({ type: [ControllerDto] })
  list(@Query() query: ControllerQueryDto): Promise<ControllerDto[]> {
    return this.controllers.list(query);
  }

  @Get('properties/:propertyId/controllers')
  @RequirePermissions('control.read')
  @ApiOperation({ summary: "A property's controllers, linked first, then ones let go" })
  @ApiOkResponse({ type: [ControllerDto] })
  @ApiNotFoundResponse({ description: 'property_not_found' })
  listForProperty(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
  ): Promise<ControllerDto[]> {
    return this.controllers.listForProperty(propertyId);
  }

  @Post('properties/:propertyId/controllers')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('control.manage')
  @ApiOperation({
    summary: 'Link a controller with its serial number and pairing code',
    description:
      "Claims it in the maker's cloud, adds its zones, puts it in the asset register (unless assetId is given) and asks it for its state.",
  })
  @ApiCreatedResponse({ type: ControllerDto })
  @ApiNotFoundResponse({ description: 'property_not_found, project_not_found, asset_not_found' })
  @ApiConflictResponse({
    description:
      'controller_already_linked, device_offline, project_wrong_property, asset_wrong_property, id_conflict',
  })
  @ApiUnprocessableEntityResponse({
    description: 'provider_not_available, device_not_found, invalid_pairing, asset_not_controller',
  })
  @ApiBadGatewayResponse({ description: "provider_unavailable: the maker's cloud failed" })
  link(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Body() body: LinkControllerDto,
  ): Promise<ControllerDto> {
    return this.controllers.link(propertyId, body);
  }

  @Get(`controllers/:${ID}`)
  @RequirePermissions('control.read')
  @ApiOperation({ summary: 'A controller with its zones, schedules and recent commands' })
  @ApiOkResponse({ type: ControllerDetailDto })
  @ApiNotFoundResponse({ description: 'controller_not_found' })
  get(@Param(ID, new ParseUUIDPipe()) id: string): Promise<ControllerDetailDto> {
    return this.controllers.get(id);
  }

  @Patch(`controllers/:${ID}`)
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: 'Rename it, set its time zone (schedules are pushed again) or notes' })
  @ApiOkResponse({ type: ControllerDto })
  @ApiNotFoundResponse({ description: 'controller_not_found' })
  @ApiConflictResponse({ description: 'version_conflict' })
  update(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Body() body: UpdateControllerDto,
  ): Promise<ControllerDto> {
    return this.controllers.update(id, body);
  }

  @Post(`controllers/:${ID}/unlink`)
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: 'Let it go (client moved, hardware replaced); its history stays' })
  @ApiOkResponse({ type: ControllerDto })
  @ApiNotFoundResponse({ description: 'controller_not_found' })
  @ApiConflictResponse({ description: 'controller_unlinked' })
  unlink(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Body() body: UnlinkControllerDto,
  ): Promise<ControllerDto> {
    return this.controllers.unlink(id, body);
  }

  @Patch(`controllers/:${ID}/zones/:zoneId`)
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: "Name a zone, or match it to a zone of the job's lighting plan" })
  @ApiOkResponse({ type: ControllerZoneDto })
  @ApiNotFoundResponse({ description: 'controller_not_found, controller_zone_not_found' })
  @ApiConflictResponse({ description: 'version_conflict, project_required' })
  @ApiUnprocessableEntityResponse({ description: 'plan_zone_not_found' })
  updateZone(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Param('zoneId', new ParseUUIDPipe()) zoneId: string,
    @Body() body: UpdateZoneDto,
  ): Promise<ControllerZoneDto> {
    return this.controllers.updateZone(id, zoneId, body);
  }

  // ---- Remote control ----

  @Post(`controllers/:${ID}/commands`)
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('control.operate')
  @ApiOperation({
    summary: 'Switch zones, all on, all off, or ask for its state now',
    description: 'Sent by the worker; poll the command (or the controller) for the result.',
  })
  @ApiAcceptedResponse({ type: ControllerCommandDto })
  @ApiNotFoundResponse({ description: 'controller_not_found' })
  @ApiConflictResponse({ description: 'controller_unlinked' })
  @ApiUnprocessableEntityResponse({
    description: 'zones_required, zone_not_on_controller, zone_repeated, zone_not_dimmable',
  })
  send(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Body() body: SendCommandDto,
  ): Promise<ControllerCommandDto> {
    return this.commands.send(id, body);
  }

  @Get(`controllers/:${ID}/commands`)
  @RequirePermissions('control.read')
  @ApiOperation({ summary: 'What was sent to it, newest first' })
  @ApiOkResponse({ type: [ControllerCommandDto] })
  listCommands(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Query() query: CommandQueryDto,
  ): Promise<ControllerCommandDto[]> {
    return this.commands.list(id, query);
  }

  // ---- Schedules ----

  @Get(`controllers/:${ID}/schedules`)
  @RequirePermissions('control.read')
  @ApiOperation({ summary: 'Its weekly lighting schedules' })
  @ApiOkResponse({ type: [ControllerScheduleDto] })
  listSchedules(@Param(ID, new ParseUUIDPipe()) id: string): Promise<ControllerScheduleDto[]> {
    return this.schedules.list(id);
  }

  @Post(`controllers/:${ID}/schedules`)
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: 'Add a schedule (sunset + 15 to 11 PM); pushed to the controller' })
  @ApiCreatedResponse({ type: ControllerScheduleDto })
  @ApiConflictResponse({ description: 'controller_unlinked, too_many_schedules' })
  @ApiUnprocessableEntityResponse({
    description: 'time_required, time_not_used, offset_not_used, zone_not_on_controller',
  })
  createSchedule(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Body() body: CreateScheduleDto,
  ): Promise<ControllerScheduleDto> {
    return this.schedules.create(id, body);
  }

  @Patch('controller-schedules/:scheduleId')
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: 'Change a schedule (or switch it off); pushed to the controller' })
  @ApiOkResponse({ type: ControllerScheduleDto })
  @ApiNotFoundResponse({ description: 'schedule_not_found' })
  @ApiConflictResponse({ description: 'version_conflict, controller_unlinked' })
  updateSchedule(
    @Param('scheduleId', new ParseUUIDPipe()) scheduleId: string,
    @Body() body: UpdateScheduleDto,
  ): Promise<ControllerScheduleDto> {
    return this.schedules.update(scheduleId, body);
  }

  @Delete('controller-schedules/:scheduleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: 'Delete a schedule; the rest are pushed to the controller' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'schedule_not_found' })
  @ApiConflictResponse({ description: 'controller_unlinked' })
  removeSchedule(@Param('scheduleId', new ParseUUIDPipe()) scheduleId: string): Promise<void> {
    return this.schedules.remove(scheduleId);
  }

  @Post(`controllers/:${ID}/schedules/sync`)
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('control.manage')
  @ApiOperation({ summary: 'Push the schedules again (after a reset or a failed push)' })
  @ApiAcceptedResponse()
  @ApiConflictResponse({ description: 'controller_unlinked' })
  syncSchedules(@Param(ID, new ParseUUIDPipe()) id: string): Promise<void> {
    return this.schedules.sync(id);
  }

  @Get(`controllers/:${ID}/schedule-preview`)
  @RequirePermissions('control.read')
  @ApiOperation({
    summary: 'When the lights will come on and go off over the next days',
    description: "Sunset and sunrise at the property's map location, in real times.",
  })
  @ApiOkResponse({ type: [ScheduleRunDto] })
  preview(
    @Param(ID, new ParseUUIDPipe()) id: string,
    @Query() query: SchedulePreviewQueryDto,
  ): Promise<ScheduleRunDto[]> {
    return this.controllers.preview(id, query);
  }
}
