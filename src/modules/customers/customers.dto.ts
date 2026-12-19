import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { PageQueryDto } from '../../common/http/pagination.dto.js';
import { CONTACT_CHANNELS, type ContactChannel } from '../../database/schema/index.js';
import { CreatePropertyDto, PropertyDto } from './properties.dto.js';

export class CreateCustomerDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Client-made UUID v7 for customers created offline. Sending the same id again returns the existing customer.',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Pat Johnson', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiPropertyOptional({ example: 'pat@example.com', nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsEmail()
  @MaxLength(320)
  email?: string | null;

  @ApiPropertyOptional({
    example: '+15125550100',
    nullable: true,
    maxLength: 50,
    description: 'Texts need the international form (+1...)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  phone?: string | null;

  @ApiPropertyOptional({ enum: CONTACT_CHANNELS, nullable: true })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsIn(CONTACT_CHANNELS)
  preferredChannel?: ContactChannel | null;

  @ApiPropertyOptional({ nullable: true, maxLength: 5000 })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string | null;

  @ApiPropertyOptional({
    type: CreatePropertyDto,
    description: 'The first property, created with the customer in one step (on site)',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => CreatePropertyDto)
  property?: CreatePropertyDto;
}

export class UpdateCustomerDto extends PartialType(
  OmitType(CreateCustomerDto, ['id', 'property'] as const),
) {
  @ApiProperty({ description: 'The version you last read. A stale version returns 409.' })
  @IsInt()
  @Min(1)
  version: number;
}

export class CustomerQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Matches name, email or phone' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;
}

export class CustomerDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ enum: CONTACT_CHANNELS, nullable: true })
  preferredChannel: ContactChannel | null;

  @ApiPropertyOptional({ nullable: true })
  notes: string | null;

  @ApiProperty()
  version: number;

  @ApiProperty()
  createdAt: Date;

  @ApiProperty()
  updatedAt: Date;
}

export class CustomerDetailDto extends CustomerDto {
  @ApiProperty({ type: [PropertyDto], description: 'Live properties, oldest first' })
  properties: PropertyDto[];
}

export class CustomerPageDto {
  @ApiProperty({ type: [CustomerDto] })
  items: CustomerDto[];

  @ApiPropertyOptional({ nullable: true })
  nextCursor: string | null;
}

/** What other modules (projects, documents, messages) show about a property's client. */
export class ClientSummaryDto {
  @ApiProperty({ format: 'uuid' })
  customerId: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ nullable: true })
  email: string | null;

  @ApiPropertyOptional({ nullable: true })
  phone: string | null;

  @ApiPropertyOptional({ enum: CONTACT_CHANNELS, nullable: true })
  preferredChannel: ContactChannel | null;

  @ApiProperty({ format: 'uuid' })
  propertyId: string;

  @ApiPropertyOptional({ nullable: true })
  propertyLabel: string | null;

  @ApiPropertyOptional({ nullable: true })
  formattedAddress: string | null;
}
