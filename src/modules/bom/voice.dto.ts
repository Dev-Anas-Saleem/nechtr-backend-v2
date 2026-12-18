import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { VOICE_CAPTURE_STATUSES } from '../../database/schema/index.js';
import { JobDto } from '../jobs/jobs.controller.js';
import { FixtureMatchDto } from './bom.dto.js';
import { BomDto } from './boms.dto.js';

export class CreateVoiceCaptureDto {
  @ApiProperty({
    example: 'twelve brass bullets, six path lights and a 300 watt transformer',
    maxLength: 5000,
    description: 'What the contractor said, from speech-to-text on the phone',
  })
  @IsString()
  @Length(1, 5000)
  transcript: string;
}

export class VoiceItemDto {
  @ApiProperty({ description: 'Position in the transcript, from 0. Send it back to apply.' })
  index: number;

  @ApiProperty({ example: 'twelve brass bullets' })
  raw: string;

  @ApiProperty({ example: 12 })
  quantity: number;

  @ApiProperty({ example: 'brass bullets' })
  phrase: string;

  @ApiProperty({ type: [FixtureMatchDto], description: 'Best first; empty when nothing fits' })
  matches: FixtureMatchDto[];
}

export class VoiceCaptureDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  bomId: string;

  @ApiProperty()
  transcript: string;

  @ApiProperty({
    enum: VOICE_CAPTURE_STATUSES,
    description: 'parsing → ready → applied, or failed when the parse job failed',
  })
  status: string;

  @ApiPropertyOptional({ enum: ['rules', 'anthropic'], nullable: true })
  parser: string | null;

  @ApiProperty({ type: [VoiceItemDto] })
  items: VoiceItemDto[];

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  jobId: string | null;

  @ApiPropertyOptional({ nullable: true })
  appliedAt: Date | null;
}

export class VoiceCaptureRequestedDto {
  @ApiProperty({ type: VoiceCaptureDto })
  capture: VoiceCaptureDto;

  @ApiProperty({ type: JobDto })
  job: JobDto;
}

export class ApplyVoiceItemDto {
  @ApiProperty({ description: 'The item index from the capture' })
  @IsInt()
  @Min(0)
  index: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'The fixture to add: the top match, another match, or any catalog fixture. A choice other ' +
      "than a confident top match teaches the company a nickname for the item's words.",
  })
  @IsOptional()
  @IsUUID()
  fixtureId?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'An accessory instead of a fixture' })
  @IsOptional()
  @IsUUID()
  accessoryId?: string;

  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(100000)
  quantity: number;
}

export class ApplyVoiceCaptureDto {
  @ApiProperty({
    type: [ApplyVoiceItemDto],
    description: 'The items to add as BOM lines. Leave an item out to skip it.',
  })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ApplyVoiceItemDto)
  items: ApplyVoiceItemDto[];
}

export class VoiceAppliedDto {
  @ApiProperty({ type: BomDto })
  bom: BomDto;

  @ApiProperty({
    type: [String],
    example: ['big brass one'],
    description: 'Nicknames the company learned from the corrections',
  })
  learnedNicknames: string[];
}
