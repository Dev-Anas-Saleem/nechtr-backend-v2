import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';

import { JobDto } from '../jobs/jobs.controller.js';
import { MediaDto } from '../media/media.dto.js';

export const RENDER_STATUSES = ['queued', 'rendering', 'succeeded', 'failed', 'removed'] as const;
export type RenderStatus = (typeof RENDER_STATUSES)[number];

export class RenderQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Only renders of this scene' })
  @IsOptional()
  @IsUUID()
  sceneId?: string;
}

class RenderErrorDto {
  @ApiProperty({ example: 'provider_rejected' })
  code: string;

  @ApiProperty()
  message: string;
}

export class RenderDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty({ format: 'uuid' })
  sceneId: string;

  @ApiProperty({
    enum: RENDER_STATUSES,
    description: 'removed: Nechtr took the image down after a report; output is null',
  })
  status: RenderStatus;

  @ApiPropertyOptional({ type: RenderErrorDto, nullable: true })
  error: RenderErrorDto | null;

  @ApiProperty({ format: 'uuid', description: 'Follow progress with GET /v1/jobs/{jobId}' })
  jobId: string;

  @ApiProperty({ format: 'uuid', description: 'The daytime photo it was made from' })
  sourceMediaId: string;

  @ApiPropertyOptional({ type: MediaDto, nullable: true, description: 'The night render' })
  output: MediaDto | null;

  @ApiProperty({ description: 'Fixtures in the design when it was requested' })
  fixtureCount: number;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;
}

export class RenderRequestedDto {
  @ApiProperty({ type: RenderDto })
  render: RenderDto;

  @ApiProperty({ type: JobDto })
  job: JobDto;
}
