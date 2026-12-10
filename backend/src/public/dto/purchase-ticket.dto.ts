import {
  IsBoolean, IsString, IsEmail, MinLength, MaxLength, IsUUID,
  IsArray, ValidateNested, IsInt, Min, Max, IsOptional, ArrayMinSize, ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';

export class TicketItemDto {
  @IsUUID() templateId: string;
  @IsInt() @Min(1) @Max(20) quantity: number;
}

export class PurchaseTicketDto {
  @IsString() @MinLength(2) @MaxLength(100) holderName: string;
  @IsEmail() holderEmail: string;
  @IsString() @MaxLength(30) holderPhone: string;

  /** The buyer agrees to get the tickets on WhatsApp too (Meta's opt-in) */
  @IsOptional() @IsBoolean() whatsapp?: boolean;

  /** Cloudflare Turnstile token (anti-robot) */
  @IsOptional() @IsString() @MaxLength(2048) captcha?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => TicketItemDto)
  items: TicketItemDto[];
}
