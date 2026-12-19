import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn } from 'class-validator';

import {
  DOCUMENT_KINDS,
  DOCUMENT_STATUSES,
  type DocumentKind,
  type DocumentStatus,
} from '../../database/schema/index.js';
import { JobDto } from '../jobs/jobs.controller.js';

export class CreateDocumentDto {
  @ApiProperty({
    enum: DOCUMENT_KINDS,
    description: 'project_summary: the design with every view and its fixtures, no prices',
  })
  @IsIn(DOCUMENT_KINDS)
  kind: DocumentKind;
}

export class DocumentErrorDto {
  @ApiProperty()
  code: string;

  @ApiProperty()
  message: string;
}

export class DocumentDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  projectId: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  customerId: string | null;

  @ApiProperty({ enum: DOCUMENT_KINDS })
  kind: DocumentKind;

  @ApiProperty()
  title: string;

  @ApiProperty({ enum: DOCUMENT_STATUSES })
  status: DocumentStatus;

  @ApiPropertyOptional({ type: DocumentErrorDto, nullable: true })
  error: DocumentErrorDto | null;

  @ApiPropertyOptional({ nullable: true })
  byteSize: number | null;

  @ApiPropertyOptional({ nullable: true })
  pageCount: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Hex SHA-256 of the PDF' })
  sha256: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Short-lived PDF link once ready' })
  downloadUrl: string | null;

  @ApiPropertyOptional({ format: 'uuid', nullable: true })
  jobId: string | null;

  @ApiPropertyOptional({ nullable: true })
  renderedAt: Date | null;

  @ApiProperty()
  createdAt: Date;
}

export class DocumentRequestedDto {
  @ApiProperty({ type: DocumentDto })
  document: DocumentDto;

  @ApiProperty({ type: JobDto })
  job: JobDto;
}
