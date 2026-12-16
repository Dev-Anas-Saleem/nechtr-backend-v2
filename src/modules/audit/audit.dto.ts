import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID } from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';

export class AuditQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ example: 'company' })
  @IsOptional()
  @IsString()
  targetType?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  targetId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  projectId?: string;
}

export class AuditEventDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  occurredAt: Date;

  @ApiProperty({ enum: ['user', 'system'] })
  actorType: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  actorUserId: string | null;

  @ApiProperty({ example: 'company.updated' })
  action: string;

  @ApiProperty({ example: 'company' })
  targetType: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  targetId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiPropertyOptional({ nullable: true })
  requestId: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Changed fields: { field: { from, to } }',
    example: { name: { from: 'Glow Co', to: 'Glow Lighting Co' } },
  })
  changes: Record<string, { from: unknown; to: unknown }> | null;

  @ApiPropertyOptional({ nullable: true })
  metadata: Record<string, unknown> | null;
}

export class AuditPageDto {
  @ApiProperty({ type: [AuditEventDto] })
  items: AuditEventDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}
