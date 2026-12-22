import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import {
  REPORT_OUTCOMES,
  REPORT_REASONS,
  REPORT_STATUSES,
  type ReportOutcome,
  type ReportReason,
  type ReportStatus,
} from '../../database/schema/index.js';

export const REPORT_TARGETS = ['render', 'video'] as const;
export type ReportTarget = (typeof REPORT_TARGETS)[number];

export class CreateContentReportDto {
  @ApiProperty({
    enum: REPORT_REASONS,
    description:
      'sexual, violent, hateful, illegal_or_dangerous, real_person (a real person shown without their consent), inaccurate (wrong lights, the house changed) or other',
  })
  @IsIn(REPORT_REASONS)
  reason: ReportReason;

  @ApiPropertyOptional({ maxLength: 2000, description: 'What is wrong, in the person’s own words' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  details?: string;
}

export class ContentReportDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: REPORT_TARGETS })
  targetType: ReportTarget;

  @ApiProperty({ format: 'uuid', description: 'The render or video' })
  targetId: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty({ enum: REPORT_REASONS })
  reason: ReportReason;

  @ApiPropertyOptional({ nullable: true, type: String })
  details: string | null;

  @ApiProperty({ enum: REPORT_STATUSES })
  status: ReportStatus;

  @ApiPropertyOptional({ enum: REPORT_OUTCOMES, nullable: true })
  outcome: ReportOutcome | null;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true, type: Date })
  resolvedAt: Date | null;
}

export class AdminContentReportQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: REPORT_STATUSES, default: 'open' })
  @IsOptional()
  @IsIn(REPORT_STATUSES)
  status: ReportStatus = 'open';

  @ApiPropertyOptional({ enum: REPORT_REASONS })
  @IsOptional()
  @IsIn(REPORT_REASONS)
  reason?: ReportReason;
}

export class AdminContentReportDto extends ContentReportDto {
  @ApiProperty({ format: 'uuid' })
  companyId: string;

  @ApiProperty()
  companyName: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  reportedBy: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  staffNote: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true, type: String })
  resolvedBy: string | null;
}

export class AdminContentReportPageDto {
  @ApiProperty({ type: [AdminContentReportDto] })
  items: AdminContentReportDto[];

  @ApiPropertyOptional({ nullable: true, type: String })
  nextCursor: string | null;
}

export class AdminContentReportDetailDto extends AdminContentReportDto {
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Short-lived address of the image or video. Null once it is taken down.',
  })
  contentUrl: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  contentType: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'What the AI was asked for: the prompt, or the words of an avatar',
  })
  askedFor: string | null;

  @ApiProperty({ example: 'black-forest-labs/flux-kontext-pro' })
  model: string;
}

export class ResolveContentReportDto {
  @ApiProperty({
    enum: REPORT_OUTCOMES,
    description:
      'removed: deletes the image or video for good, and videos made from the image. kept: it stays.',
  })
  @IsIn(REPORT_OUTCOMES)
  outcome: ReportOutcome;

  @ApiPropertyOptional({ maxLength: 2000, description: 'For staff only' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
