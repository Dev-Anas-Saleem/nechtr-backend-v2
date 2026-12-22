import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsObject, IsOptional, IsString, Length, Min } from 'class-validator';

import { COMPANY_ROLES } from '../authz/permissions.js';

export class CreateCompanyDto {
  @ApiProperty({ example: 'Glow Landscape Lighting', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;
}

export class UpdateCompanyDto {
  @ApiProperty({
    description: 'The version you last read. A stale version returns 409.',
    example: 1,
  })
  @IsInt()
  @Min(1)
  version: number;

  @ApiPropertyOptional({ minLength: 1, maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, example: { units: 'ft' } })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    example: { primaryColor: '#F5B700' },
  })
  @IsOptional()
  @IsObject()
  branding?: Record<string, unknown>;
}

export class CompanyDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  settings: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  branding: Record<string, unknown>;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class MemberDto {
  @ApiProperty({ format: 'uuid' })
  userId: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  displayName: string | null;

  @ApiProperty({ enum: COMPANY_ROLES })
  role: string;

  @ApiProperty({ enum: ['active', 'invited', 'removed'] })
  status: string;

  @ApiProperty({ description: 'Send it back when changing the role' })
  version: number;
}
