import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, IsUUID, Length, MaxLength, Min } from 'class-validator';

export class CreateSceneDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Client-made UUID v7 for scenes created offline.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Front yard', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiPropertyOptional({
    description: 'Sort order, lowest first. Defaults to the end of the list.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;
}

export class UpdateSceneDto extends PartialType(OmitType(CreateSceneDto, ['id'] as const)) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class SceneDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  position: number;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    description: 'Site photo. Set with PUT /v1/projects/{id}/scenes/{sceneId}/photo',
  })
  photoMediaId: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}
