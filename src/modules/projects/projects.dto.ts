import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import { PROJECT_STATUSES, type ProjectStatus } from '../../database/schema/index.js';

export class CreateProjectDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Client-made UUID v7 for projects created offline. Sending the same id again returns the existing project.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Johnson residence', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiPropertyOptional({ enum: PROJECT_STATUSES, default: 'draft' })
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatus;

  @ApiPropertyOptional({ example: 'Pat Johnson', nullable: true, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  clientName?: string | null;

  @ApiPropertyOptional({ example: 'pat@example.com', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsEmail()
  @MaxLength(320)
  clientEmail?: string | null;

  @ApiPropertyOptional({ example: '+1 555 0100', nullable: true, maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  clientPhone?: string | null;

  @ApiPropertyOptional({ example: '12 Oak Lane, Austin, TX 78701', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({ example: 30.2672, nullable: true, description: 'Send with longitude' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsLatitude()
  latitude?: number | null;

  @ApiPropertyOptional({ example: -97.7431, nullable: true, description: 'Send with latitude' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsLongitude()
  longitude?: number | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateProjectDto extends PartialType(OmitType(CreateProjectDto, ['id'] as const)) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class ProjectQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Matches the project name or client name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: PROJECT_STATUSES })
  @IsOptional()
  @IsIn(PROJECT_STATUSES)
  status?: ProjectStatus;
}

export class ProjectDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: PROJECT_STATUSES })
  status: ProjectStatus;

  @ApiPropertyOptional({ nullable: true })
  clientName: string | null;

  @ApiPropertyOptional({ nullable: true })
  clientEmail: string | null;

  @ApiPropertyOptional({ nullable: true })
  clientPhone: string | null;

  @ApiPropertyOptional({ nullable: true })
  address: string | null;

  @ApiPropertyOptional({ nullable: true })
  latitude: number | null;

  @ApiPropertyOptional({ nullable: true })
  longitude: number | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class ProjectPageDto {
  @ApiProperty({ type: [ProjectDto] })
  items: ProjectDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}
