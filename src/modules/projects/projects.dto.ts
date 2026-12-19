import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import { PROJECT_STAGES, type ProjectStage } from '../../database/schema/index.js';
import { ClientSummaryDto } from '../customers/customers.dto.js';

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

  @ApiPropertyOptional({
    enum: PROJECT_STAGES,
    default: 'design',
    description: 'Where the job is. Later modules move it by events; for now it is set by hand.',
  })
  @IsOptional()
  @IsIn(PROJECT_STAGES)
  stage?: ProjectStage;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: "The client's property (POST /v1/customers). Null while a draft has no client.",
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  propertyId?: string | null;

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
  @ApiPropertyOptional({ description: "Matches the project name or the client's name" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ enum: PROJECT_STAGES })
  @IsOptional()
  @IsIn(PROJECT_STAGES)
  stage?: ProjectStage;

  @ApiPropertyOptional({ format: 'uuid', description: 'Projects at this property' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: "Projects at any of this client's properties",
  })
  @IsOptional()
  @IsUUID()
  customerId?: string;
}

export class ProjectDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ enum: PROJECT_STAGES })
  stage: ProjectStage;

  @ApiProperty({ description: 'When the stage last changed' })
  stageChangedAt: Date;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  propertyId: string | null;

  @ApiPropertyOptional({
    type: ClientSummaryDto,
    nullable: true,
    description: 'Who the job is for and where, from the property',
  })
  client: ClientSummaryDto | null;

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
