import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import { DEVICE_PLATFORMS, type DevicePlatform } from '../../database/schema/index.js';

export class NotificationQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  unreadOnly?: boolean;
}

export class NotificationDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'render.succeeded' })
  type: string;

  @ApiProperty({ example: 'Your night render is ready' })
  title: string;

  @ApiProperty()
  body: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    example: { projectId: '…', sceneId: '…', renderId: '…' },
  })
  data: Record<string, string>;

  @ApiPropertyOptional({ nullable: true })
  readAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}

export class NotificationPageDto {
  @ApiProperty({ type: [NotificationDto] })
  items: NotificationDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;

  @ApiProperty({ description: 'Unread notifications in this company, for the badge' })
  unreadCount: number;
}

export class RegisterDeviceDto {
  @ApiProperty({ description: 'Firebase Cloud Messaging registration token' })
  @IsString()
  @Length(20, 4096)
  token: string;

  @ApiProperty({ enum: DEVICE_PLATFORMS })
  @IsIn(DEVICE_PLATFORMS)
  platform: DevicePlatform;
}

export class DeviceDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: DEVICE_PLATFORMS })
  platform: DevicePlatform;

  @ApiProperty()
  lastSeenAt: Date;
}
