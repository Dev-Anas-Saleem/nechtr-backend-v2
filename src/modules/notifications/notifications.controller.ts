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
  Query,
} from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { Authenticated, RequirePermissions } from '../authz/decorators.js';
import {
  DeviceDto,
  NotificationPageDto,
  NotificationQueryDto,
  RegisterDeviceDto,
} from './notifications.dto.js';
import { NotificationsService } from './notifications.service.js';

@ApiTags('notifications')
@Controller({ version: '1' })
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @RequirePermissions('company.read')
  @ApiOperation({ summary: "The caller's notifications in this company, newest first" })
  @ApiOkResponse({ type: NotificationPageDto })
  list(@Query() query: NotificationQueryDto): Promise<NotificationPageDto> {
    return this.notifications.list(query);
  }

  @Post('notifications/read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'Mark every notification in this company read' })
  @ApiNoContentResponse()
  markAllRead(): Promise<void> {
    return this.notifications.markAllRead();
  }

  @Post('notifications/:notificationId/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('company.read')
  @ApiOperation({ summary: 'Mark one notification read' })
  @ApiNoContentResponse()
  markRead(@Param('notificationId', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.notifications.markRead(id);
  }

  @Post('me/devices')
  @HttpCode(HttpStatus.OK)
  @Authenticated()
  @ApiOperation({ summary: 'Register this device for push notifications (call after sign-in)' })
  @ApiOkResponse({ type: DeviceDto })
  registerDevice(@Body() body: RegisterDeviceDto): Promise<DeviceDto> {
    return this.notifications.registerDevice(body);
  }

  @Delete('me/devices/:deviceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Authenticated()
  @ApiOperation({ summary: 'Stop push to this device (call on sign-out)' })
  @ApiNoContentResponse()
  unregisterDevice(@Param('deviceId', new ParseUUIDPipe()) id: string): Promise<void> {
    return this.notifications.unregisterDevice(id);
  }
}
