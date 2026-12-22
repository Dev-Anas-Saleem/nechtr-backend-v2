import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

import {
  MOTION_STYLES,
  VIDEO_KINDS,
  type MotionStyle,
  type VideoKind,
} from '../../database/schema/index.js';
import { JobDto } from '../jobs/jobs.controller.js';
import { MediaDto } from '../media/media.dto.js';
import { MOTION_DURATIONS, type MotionDuration } from './motion-video.js';
import { SCRIPT_MAX_LENGTH } from './video-script.js';

export const VIDEO_STATUSES = ['queued', 'generating', 'succeeded', 'failed', 'removed'] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number];

/** Provider ids are short tokens; this keeps anything odd out of the provider request. */
const PROVIDER_ID = /^[\w.:-]{1,200}$/;

export class CreatePresenterDto {
  @ApiProperty({ example: 'Matthew', minLength: 1, maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name: string;

  @ApiProperty({ description: 'HeyGen avatar id (from the avatar or digital twin in HeyGen)' })
  @Matches(PROVIDER_ID, { message: 'avatarId must be 1 to 200 letters, digits or . : _ -' })
  avatarId: string;

  @ApiPropertyOptional({
    nullable: true,
    description: "HeyGen voice id. Leave empty to use the avatar's own voice.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Matches(PROVIDER_ID, { message: 'voiceId must be 1 to 200 letters, digits or . : _ -' })
  voiceId?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'The team member this avatar is of. One live avatar per member.',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  userId?: string | null;
}

export class UpdatePresenterDto extends PartialType(CreatePresenterDto) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class PresenterDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  avatarId: string;

  @ApiPropertyOptional({ nullable: true })
  voiceId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  userId: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;
}

export class PresenterSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class CreateVideoDto {
  @ApiProperty({ format: 'uuid', description: 'A finished night render of this project' })
  @IsUUID()
  renderId: string;

  @ApiProperty({
    enum: VIDEO_KINDS,
    description:
      'motion: a short clip made from the render. presenter: your AI avatar presenting the design in front of it.',
  })
  @IsIn(VIDEO_KINDS)
  kind: VideoKind;

  @ApiPropertyOptional({
    enum: MOTION_STYLES,
    default: 'lights_on',
    description:
      'Motion only. lights_on starts on the daytime photo and ends on the render; night_drift is a slow camera move at night.',
  })
  @IsOptional()
  @IsIn(MOTION_STYLES)
  style?: MotionStyle;

  @ApiPropertyOptional({ enum: MOTION_DURATIONS, default: 5, description: 'Motion only' })
  @IsOptional()
  @IsIn(MOTION_DURATIONS)
  durationSeconds?: MotionDuration;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      "Presenter only. Defaults to your own avatar, or the company's only one. GET .../videos/script previews the words.",
  })
  @IsOptional()
  @IsUUID()
  presenterId?: string;

  @ApiPropertyOptional({
    maxLength: SCRIPT_MAX_LENGTH,
    description:
      'Presenter only. What the avatar says; defaults to a script built from the design.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(SCRIPT_MAX_LENGTH)
  script?: string;
}

export class ScriptQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  renderId: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  presenterId?: string;
}

export class ScriptPreviewDto {
  @ApiProperty({ type: PresenterSummaryDto })
  presenter: PresenterSummaryDto;

  @ApiProperty({ description: 'The default words, ready to edit and send back as `script`' })
  script: string;
}

class VideoErrorDto {
  @ApiProperty({ example: 'video_failed' })
  code: string;

  @ApiProperty()
  message: string;
}

export class VideoDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty({ format: 'uuid', description: 'The night render it was made from' })
  renderId: string;

  @ApiProperty({ enum: VIDEO_KINDS })
  kind: VideoKind;

  @ApiPropertyOptional({ enum: MOTION_STYLES, nullable: true })
  style: MotionStyle | null;

  @ApiPropertyOptional({ type: PresenterSummaryDto, nullable: true })
  presenter: PresenterSummaryDto | null;

  @ApiPropertyOptional({ nullable: true, description: 'What the avatar says (presenter videos)' })
  script: string | null;

  @ApiPropertyOptional({ nullable: true })
  durationSeconds: number | null;

  @ApiProperty({
    enum: VIDEO_STATUSES,
    description: 'removed: Nechtr took the video down after a report; output is null',
  })
  status: VideoStatus;

  @ApiPropertyOptional({ type: VideoErrorDto, nullable: true })
  error: VideoErrorDto | null;

  @ApiProperty({ format: 'uuid', description: 'Follow progress with GET /v1/jobs/{jobId}' })
  jobId: string;

  @ApiPropertyOptional({ type: MediaDto, nullable: true, description: 'The finished video' })
  output: MediaDto | null;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true })
  completedAt: Date | null;
}

export class VideoRequestedDto {
  @ApiProperty({ type: VideoDto })
  video: VideoDto;

  @ApiProperty({ type: JobDto })
  job: JobDto;
}
