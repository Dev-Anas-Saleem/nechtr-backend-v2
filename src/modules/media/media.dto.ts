import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

import { MEDIA_KINDS, MEDIA_STATUSES } from '../../database/schema/index.js';

/** Photo formats the render models accept. The app converts HEIC to JPEG before uploading. */
export const PHOTO_CONTENT_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;
export type PhotoContentType = keyof typeof PHOTO_CONTENT_TYPES;

export class CreateUploadDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Client-made UUID v7. Repeating it returns the same media and a fresh URL.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ enum: Object.keys(PHOTO_CONTENT_TYPES), example: 'image/jpeg' })
  @IsIn(Object.keys(PHOTO_CONTENT_TYPES))
  contentType: PhotoContentType;

  @ApiProperty({ description: 'File size in bytes', example: 3_145_728 })
  @IsInt()
  @Min(1)
  byteSize: number;

  @ApiPropertyOptional({ example: 'IMG_0412.jpg', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  filename?: string;

  @ApiPropertyOptional({ description: 'Pixels, as the app measured them', example: 4032 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20_000)
  width?: number;

  @ApiPropertyOptional({ example: 3024 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20_000)
  height?: number;
}

export class SetScenePhotoDto {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    description: 'An uploaded photo of this project, or null to remove the photo',
  })
  @ValidateIf((_, value) => value !== null)
  @IsUUID()
  mediaId: string | null;

  @ApiProperty({ description: "The scene's version you last read. A stale version returns 409." })
  @IsInt()
  @Min(1)
  version: number;
}

export class PresignedRequestDto {
  @ApiProperty({ enum: ['PUT', 'GET'] })
  method: 'PUT' | 'GET';

  @ApiProperty()
  url: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Send these headers exactly as given',
  })
  headers: Record<string, string>;

  @ApiProperty()
  expiresAt: Date;
}

export class MediaDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ format: 'uuid' })
  projectId: string;

  @ApiProperty({ enum: MEDIA_KINDS })
  kind: string;

  @ApiProperty({ enum: MEDIA_STATUSES })
  status: string;

  @ApiProperty()
  contentType: string;

  @ApiPropertyOptional({ nullable: true })
  byteSize: number | null;

  @ApiPropertyOptional({ nullable: true })
  width: number | null;

  @ApiPropertyOptional({ nullable: true })
  height: number | null;

  @ApiPropertyOptional({ nullable: true })
  filename: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Download URL, only when ready' })
  url: string | null;

  @ApiPropertyOptional({ nullable: true })
  urlExpiresAt: Date | null;

  @ApiProperty()
  createdAt: Date;

  @ApiPropertyOptional({ nullable: true })
  uploadedAt: Date | null;
}

export class UploadDto {
  @ApiProperty({ type: MediaDto })
  media: MediaDto;

  @ApiProperty({ type: PresignedRequestDto, description: 'PUT the file bytes here' })
  upload: PresignedRequestDto;
}
