import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';

import { JOB_STATUSES } from '../../database/schema/index.js';
import { RequirePermissions } from '../authz/decorators.js';
import { JobsService, type JobRow } from './jobs.service.js';

class JobErrorDto {
  @ApiProperty({ example: 'provider_timeout' })
  code: string;

  @ApiProperty()
  message: string;
}

export class JobDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'render.generate' })
  type: string;

  @ApiProperty({ enum: JOB_STATUSES })
  status: string;

  @ApiProperty()
  attempts: number;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, nullable: true })
  result: Record<string, unknown> | null;

  @ApiPropertyOptional({ type: JobErrorDto, nullable: true })
  error: JobErrorDto | null;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true })
  startedAt: Date | null;

  @ApiPropertyOptional({ nullable: true })
  finishedAt: Date | null;
}

export function toJobDto(job: JobRow): JobDto {
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    attempts: job.attempts,
    result: job.result,
    error: job.error ? { code: job.error.code, message: job.error.message } : null,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  };
}

@ApiTags('jobs')
@Controller({ path: 'jobs', version: '1' })
export class JobsController {
  constructor(private readonly jobs: JobsService) {}

  @Get(':id')
  @RequirePermissions('job.read')
  @ApiOperation({ summary: 'Status and result of an async job (render, video, ...)' })
  @ApiOkResponse({ type: JobDto })
  async get(@Param('id', new ParseUUIDPipe()) id: string): Promise<JobDto> {
    return toJobDto(await this.jobs.get(id));
  }
}
