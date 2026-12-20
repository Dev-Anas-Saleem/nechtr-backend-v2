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
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

import { RequirePermissions } from '../authz/decorators.js';
import {
  AppointmentDto,
  AppointmentListDto,
  AppointmentQueryDto,
  BusyQueryDto,
  CancelAppointmentDto,
  CreateAppointmentDto,
  MemberBusyDto,
  UpdateAppointmentDto,
} from './appointments.dto.js';
import { AppointmentsService } from './appointments.service.js';

@ApiTags('scheduling')
@Controller({ version: '1' })
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Post('appointments')
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions('schedule.edit')
  @ApiOperation({
    summary: 'Book an appointment: consultation, night demo, install day, walkthrough, service',
    description:
      'Checks that no team member is booked twice. Booking a lead marks it booked. With notifyClient (default) the client gets a text or email now and a reminder before it.',
  })
  @ApiCreatedResponse({ type: AppointmentDto })
  @ApiConflictResponse({ description: 'schedule_conflict (lists the clashes), id_conflict' })
  @ApiUnprocessableEntityResponse({
    description: 'appointment_time_invalid, not_a_member, project_property_mismatch',
  })
  create(@Body() body: CreateAppointmentDto): Promise<AppointmentDto> {
    return this.appointments.create(body);
  }

  @Get('appointments')
  @RequirePermissions('schedule.read')
  @ApiOperation({
    summary: 'The calendar: appointments in a time range, or of one lead, project or property',
  })
  @ApiOkResponse({ type: AppointmentListDto })
  @ApiBadRequestResponse({ description: 'range_required, range_invalid' })
  list(@Query() query: AppointmentQueryDto): Promise<AppointmentListDto> {
    return this.appointments.list(query);
  }

  @Get('appointments/:appointmentId')
  @RequirePermissions('schedule.read')
  @ApiOperation({ summary: 'One appointment, with the client and the address' })
  @ApiOkResponse({ type: AppointmentDto })
  @ApiNotFoundResponse({ description: 'appointment_not_found' })
  get(@Param('appointmentId', new ParseUUIDPipe()) appointmentId: string): Promise<AppointmentDto> {
    return this.appointments.get(appointmentId);
  }

  @Patch('appointments/:appointmentId')
  @RequirePermissions('schedule.edit')
  @ApiOperation({
    summary: 'Move, reassign or edit an appointment, or mark it done or a no-show (audited)',
    description: 'A new time tells the client (with notifyClient) and resets the reminder.',
  })
  @ApiOkResponse({ type: AppointmentDto })
  @ApiConflictResponse({
    description: 'version_conflict, schedule_conflict, appointment_cancelled',
  })
  update(
    @Param('appointmentId', new ParseUUIDPipe()) appointmentId: string,
    @Body() body: UpdateAppointmentDto,
  ): Promise<AppointmentDto> {
    return this.appointments.update(appointmentId, body);
  }

  @Post('appointments/:appointmentId/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('schedule.edit')
  @ApiOperation({ summary: 'Cancel an appointment, and tell the client (audited)' })
  @ApiOkResponse({ type: AppointmentDto })
  @ApiConflictResponse({ description: 'version_conflict' })
  cancel(
    @Param('appointmentId', new ParseUUIDPipe()) appointmentId: string,
    @Body() body: CancelAppointmentDto,
  ): Promise<AppointmentDto> {
    return this.appointments.cancel(appointmentId, body);
  }

  @Get('schedule/busy')
  @RequirePermissions('schedule.read')
  @ApiOperation({ summary: 'When each team member is already booked, to find a free slot' })
  @ApiOkResponse({ type: [MemberBusyDto] })
  busy(@Query() query: BusyQueryDto): Promise<MemberBusyDto[]> {
    return this.appointments.busy(query);
  }
}
