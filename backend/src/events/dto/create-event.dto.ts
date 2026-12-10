import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsDateString,
  IsInt,
  Min,
  MaxLength,
  IsEnum,
  IsIn,
  IsArray,
  ArrayMaxSize,
  IsBoolean,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EventStatus, EventType } from '@prisma/client';

export class CreateEventDto {
  @ApiProperty({ example: 'Annual Tech Conference 2026' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiPropertyOptional({ example: 'A premier technology conference bringing together industry leaders.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ example: ['Fally Ipupa', 'Ferre Gola'], description: 'Artists, bands or speakers' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  performers?: string[];

  @ApiProperty({ example: 'Grand Convention Center' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  venue: string;

  @ApiPropertyOptional({ example: '123 Main Street, Suite 100' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiProperty({ example: 'New York' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city: string;

  @ApiProperty({ example: 'USA' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  country: string;

  @ApiProperty({ example: '2026-09-15T09:00:00Z' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ example: '2026-09-17T18:00:00Z' })
  @IsDateString()
  endDate: string;

  @ApiProperty({ example: 5000 })
  @IsInt()
  @Min(1)
  totalCapacity: number;

  @ApiPropertyOptional({ enum: EventStatus, default: EventStatus.DRAFT })
  @IsOptional()
  @IsEnum(EventStatus)
  status?: EventStatus;

  @ApiPropertyOptional({ enum: EventType, default: EventType.OTHER })
  @IsOptional()
  @IsEnum(EventType)
  type?: EventType;

  @ApiPropertyOptional({ example: 'USD', enum: ['CDF','USD','EUR','XAF','GBP'] })
  @IsOptional()
  @IsString()
  @IsIn(['CDF','USD','EUR','XAF','GBP'])
  currency?: string;

  @ApiPropertyOptional({ enum: ['ORGANIZER', 'BUYER'], description: "Who pays ZAYA's 9 % on paid tickets" })
  @IsOptional()
  @IsIn(['ORGANIZER', 'BUYER'])
  feePayer?: 'ORGANIZER' | 'BUYER';

  @ApiPropertyOptional({
    example: 'Africa/Lubumbashi',
    description: "IANA zone of the event's city; startDate and endDate are instants (UTC). Default: Africa/Kinshasa",
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timeZone?: string;

  @ApiPropertyOptional({ default: true, description: 'Keep the event on the public site (marked as ended) once it is over' })
  @IsOptional()
  @IsBoolean()
  showAfterEnd?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Bought tickets are shown in the ZAYA app only, with a QR that changes every 30 seconds' })
  @IsOptional()
  @IsBoolean()
  appOnlyTickets?: boolean;

  @ApiPropertyOptional({ example: 'https://example.com/banner.jpg' })
  @IsOptional()
  @IsString()
  bannerUrl?: string;
}
