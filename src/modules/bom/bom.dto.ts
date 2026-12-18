import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  Length,
} from 'class-validator';

import { FIXTURE_TYPES } from '../../database/schema/index.js';

/** The catalog fixture a nickname or match points at. */
export class FixtureRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  brandName: string;

  @ApiProperty()
  model: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: FIXTURE_TYPES })
  fixtureType: string;

  @ApiPropertyOptional({ nullable: true })
  wattage: number | null;

  @ApiProperty({ description: 'False when the fixture has since been retired from the catalog' })
  active: boolean;
}

// ---- Nicknames ----

export class CreateNicknameDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Client-made UUID v7 for offline edits' })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({
    example: 'big brass one',
    maxLength: 100,
    description: 'What the crew calls it. Stored normalized (lower case, singular, 4w, 2700k).',
  })
  @IsString()
  @Length(1, 100)
  phrase: string;

  @ApiProperty({ format: 'uuid', description: 'A fixture from the catalog' })
  @IsUUID()
  fixtureId: string;
}

export class NicknameDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ example: 'big brass one' })
  phrase: string;

  @ApiProperty({ type: FixtureRefDto })
  fixture: FixtureRefDto;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  version: number;
}

// ---- Matching ----

export class MatchRequestDto {
  @ApiProperty({
    type: [String],
    example: ['brass bullets 4 watt', 'big brass one', 'LR-PATH-200'],
    description: 'Phrases without quantities, one per part',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @Length(1, 200, { each: true })
  phrases: string[];
}

export class FixtureMatchDto {
  @ApiProperty({ type: FixtureRefDto })
  fixture: FixtureRefDto;

  @ApiProperty({ minimum: 0, maximum: 1, example: 0.85 })
  score: number;

  @ApiProperty({
    enum: ['high', 'medium', 'low'],
    description: 'high: safe to add without asking; medium: confirm; low: show as a suggestion',
  })
  confidence: string;

  @ApiProperty({
    enum: ['nickname', 'alias', 'model', 'name'],
    description:
      "Why it matched: the company's nickname, a catalog alias, the model number, or words",
  })
  reason: string;
}

export class PhraseMatchesDto {
  @ApiProperty()
  phrase: string;

  @ApiProperty({ type: [FixtureMatchDto], description: 'Best first; empty when nothing fits' })
  matches: FixtureMatchDto[];
}
