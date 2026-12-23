import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

import { AI_FEATURES, type AiFeature } from '../../database/schema/index.js';

export const AI_PERMISSION_STATUSES = ['not_asked', 'allowed', 'withdrawn', 'changed'] as const;
export type AiPermissionStatus = (typeof AI_PERMISSION_STATUSES)[number];

export class AiRecipientDto {
  @ApiProperty({ example: 'Replicate' })
  name: string;

  @ApiProperty({ example: 'Runs the AI model' })
  role: string;

  @ApiProperty({ example: 'https://replicate.com/privacy' })
  privacyUrl: string;
}

export class AiPermissionDto {
  @ApiProperty({ enum: AI_FEATURES })
  feature: AiFeature;

  @ApiProperty({ example: 'Night renders' })
  title: string;

  @ApiProperty({ description: 'Why the data is sent' })
  purpose: string;

  @ApiProperty({ type: [String], description: 'What is sent. Show every line.' })
  dataSent: string[];

  @ApiProperty({ type: [AiRecipientDto], description: 'Who gets it. Show every one.' })
  recipients: AiRecipientDto[];

  @ApiProperty()
  note: string;

  @ApiProperty({ description: 'Send it back when the person allows this' })
  disclosureVersion: string;

  @ApiProperty({
    enum: AI_PERMISSION_STATUSES,
    description:
      'Only `allowed` lets data be sent. `changed`: they allowed it before, but what is sent or who gets it is different now, so ask again.',
  })
  status: AiPermissionStatus;

  @ApiPropertyOptional({ nullable: true, description: 'When they last allowed it' })
  allowedAt: Date | null;
}

export class AllowAiDto {
  @ApiProperty({ description: '`disclosureVersion` of the text the person was shown' })
  @IsString()
  @MaxLength(300)
  disclosureVersion: string;
}
