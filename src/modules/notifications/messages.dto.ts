import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  MESSAGE_CHANNELS,
  MESSAGE_STATUSES,
  type MessageChannel,
  type MessageStatus,
} from '../../database/schema/index.js';

export class MessageErrorDto {
  @ApiProperty()
  code: string;

  @ApiProperty()
  message: string;
}

export class MessageDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: MESSAGE_CHANNELS })
  channel: MessageChannel;

  @ApiProperty({ description: 'Email address or phone number' })
  recipient: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId: string | null;

  @ApiPropertyOptional({ nullable: true })
  subject: string | null;

  @ApiProperty()
  body: string;

  @ApiProperty({ enum: MESSAGE_STATUSES })
  status: MessageStatus;

  @ApiPropertyOptional({ type: MessageErrorDto, nullable: true })
  error: MessageErrorDto | null;

  @ApiPropertyOptional({ nullable: true })
  sentAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}
