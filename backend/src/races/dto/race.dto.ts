import {
  IsIn, IsString, IsNotEmpty, IsOptional, IsNumber, Min, Max, MaxLength, IsBoolean, IsInt, IsEnum,
  IsArray, ArrayMaxSize, ArrayMinSize, ValidateNested, IsDateString,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RaceSurface } from '@prisma/client';

// ─── Organizer: races and their price tiers ───────────────────────────────────

export class PriceTierDto {
  @ApiProperty({ example: 'Early bird' })
  @IsString() @IsNotEmpty() @MaxLength(40) label: string;

  @ApiProperty({ example: 25, description: 'In the event currency; 0 = free' })
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) amount: number;

  @ApiProperty({ example: '2027-01-01T00:00:00Z' })
  @IsDateString() startsAt: string;

  @ApiProperty({ example: '2027-02-01T00:00:00Z', description: 'End excluded' })
  @IsDateString() endsAt: string;
}

export class CreateRaceDto {
  @ApiProperty({ example: 'Marathon' })
  @IsString() @IsNotEmpty() @MaxLength(80) name: string;

  @ApiProperty({ example: 42.195 })
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.1) @Max(500) distanceKm: number;

  @ApiPropertyOptional({ enum: RaceSurface, default: RaceSurface.ROAD })
  @IsOptional() @IsEnum(RaceSurface) surface?: RaceSurface;

  @ApiProperty({ example: '2027-03-14T06:00:00Z' })
  @IsDateString() startAt: string;

  @ApiProperty({ example: 500 })
  @IsInt() @Min(1) @Max(100_000) capacity: number;

  @ApiPropertyOptional({ example: 18, description: 'Age on the race day' })
  @IsOptional() @IsInt() @Min(0) @Max(100) minAge?: number | null;

  @ApiProperty({ example: 1 })
  @IsInt() @Min(1) @Max(10_000_000) bibStart: number;

  @ApiProperty({ example: 999 })
  @IsInt() @Min(1) @Max(10_000_000) bibEnd: number;

  @ApiPropertyOptional()
  @IsOptional() @IsInt() @Min(0) @Max(1000) position?: number;

  @ApiProperty({ type: [PriceTierDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10)
  @ValidateNested({ each: true }) @Type(() => PriceTierDto)
  priceTiers: PriceTierDto[];
}

export class UpdateRaceDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(80) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.1) @Max(500) distanceKm?: number;
  @ApiPropertyOptional({ enum: RaceSurface }) @IsOptional() @IsEnum(RaceSurface) surface?: RaceSurface;
  @ApiPropertyOptional() @IsOptional() @IsDateString() startAt?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100_000) capacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100) minAge?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10_000_000) bibStart?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10_000_000) bibEnd?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1000) position?: number;
}

export class ReplaceTiersDto {
  @ApiProperty({ type: [PriceTierDto], description: 'Replaces the race tiers' })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10)
  @ValidateNested({ each: true }) @Type(() => PriceTierDto)
  priceTiers: PriceTierDto[];
}

// ─── Organizer: rules of the event ────────────────────────────────────────────

export class RaceSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() certificateRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsDateString() certificateDeadline?: string | null;

  @ApiPropertyOptional({ description: 'Transfers allowed until then; null = no transfer' })
  @IsOptional() @IsDateString() transferDeadline?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) transferFee?: number | null;

  @ApiPropertyOptional({ description: 'Deferrals allowed until then; null = no deferral' })
  @IsOptional() @IsDateString() deferralDeadline?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) deferralFee?: number | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) refundPolicy?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsDateString() refundDeadline?: string | null;

  @ApiPropertyOptional({ description: 'Race rules (text or link) the runner accepts' })
  @IsOptional() @IsString() @MaxLength(5000) rules?: string | null;

  @ApiPropertyOptional({ example: ['XS', 'S', 'M', 'L', 'XL', 'XXL'] })
  @IsOptional() @IsArray() @ArrayMaxSize(15) @IsString({ each: true }) @MaxLength(10, { each: true })
  tshirtSizes?: string[];

  @ApiPropertyOptional({ description: 'Organizer questions (same shape as the invitations form, with DATE and FILE)' })
  @IsOptional() @IsArray() customFields?: unknown[];

  @ApiPropertyOptional({ example: 10 })
  @IsOptional() @IsInt() @Min(1) @Max(500) maxFreePerOrder?: number;

  @ApiPropertyOptional({ example: ['MEDAL', 'TIMING_CHIP', 'TSHIRT'], description: 'What the registration includes' })
  @IsOptional() @IsArray() @ArrayMaxSize(6) @IsString({ each: true }) included?: string[];

  @ApiPropertyOptional({ example: ['Parcours plat'], description: '5 labels at most' })
  @IsOptional() @IsArray() @ArrayMaxSize(5) @IsString({ each: true }) @MaxLength(30, { each: true }) labels?: string[];

  @ApiPropertyOptional({ description: 'Questions and answers: [{ q, a }], 20 at most' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) faq?: { q: string; a: string }[];

  @ApiPropertyOptional({ description: 'YouTube, Facebook or Vimeo link' })
  @IsOptional() @IsString() @MaxLength(500) videoUrl?: string | null;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) pickupPlace?: string | null;
  @ApiPropertyOptional({ example: 'Vendredi 11 et samedi 12 juin, 10 h – 18 h' })
  @IsOptional() @IsString() @MaxLength(500) pickupHours?: string | null;
  @ApiPropertyOptional({ description: 'Map link of the pickup place (Google Maps…)' })
  @IsOptional() @IsString() @MaxLength(500) pickupMapUrl?: string | null;
}

// ─── Runner: registration ─────────────────────────────────────────────────────

export class RunnerDto {
  @ApiProperty({ description: 'Ignored when taking a transferred bib' }) @IsOptional() @IsString() @IsNotEmpty() raceId: string;
  @ApiProperty({ example: 'Grâce' }) @IsString() @MaxLength(60) firstName: string;
  @ApiProperty({ example: 'Mbuyi' }) @IsString() @MaxLength(60) lastName: string;
  @ApiProperty({ example: '1994-05-21' }) @IsString() @MaxLength(10) birthDate: string;
  @ApiProperty({ enum: ['F', 'M'] }) @IsString() @MaxLength(1) sex: string;
  @ApiProperty({ example: 'CD', description: 'ISO 3166 code' }) @IsString() @MaxLength(2) nationality: string;
  @ApiPropertyOptional({ description: 'Empty when the runner has none: the bib goes by SMS and WhatsApp' }) @IsOptional() @IsString() @MaxLength(120) email?: string;
  @ApiProperty({ example: '0891234567' }) @IsString() @MaxLength(30) phone: string;
  @ApiProperty() @IsString() @MaxLength(100) emergencyName: string;
  @ApiProperty() @IsString() @MaxLength(30) emergencyPhone: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) tshirtSize?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) club?: string;
  @ApiPropertyOptional({ description: 'Answers to the organizer questions, by question id' })
  @IsOptional() answers?: Record<string, unknown>;
  @ApiProperty() @IsBoolean() rulesAccepted: boolean;
}

export class RaceRegisterDto {
  @ApiProperty({ type: [RunnerDto] })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50)
  @ValidateNested({ each: true }) @Type(() => RunnerDto)
  runners: RunnerDto[];

  @ApiPropertyOptional({ enum: ['mobile_money', 'card'], description: 'Required when something is to pay' })
  @IsOptional() @IsString() paymentMethod?: 'mobile_money' | 'card';

  @ApiPropertyOptional({ description: 'Mobile money number that pays; the account\'s number when left out' })
  @IsOptional() @IsString() @MaxLength(30) payerPhone?: string;

  @ApiPropertyOptional({ description: 'Cloudflare Turnstile token (anti-robot), asked when registering without an account' })
  @IsOptional() @IsString() @MaxLength(2048) captcha?: string;

  @ApiPropertyOptional({ description: 'The bibs on WhatsApp too: the registering number agrees (Meta\'s opt-in)' })
  @IsOptional() @IsBoolean() whatsapp?: boolean;

  @ApiPropertyOptional({ description: 'Waiting-list invitation: the first runner of its race takes the place held for this account' })
  @IsOptional() @IsString() @MaxLength(100) waitlistToken?: string;
}

// ─── Runner: after registering ────────────────────────────────────────────────

export class StartTransferDto {
  @ApiPropertyOptional({ description: 'E-mail of the person taking the bib' })
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @ApiPropertyOptional({ description: 'Or their phone (the link is sent by SMS)' })
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
}

export class AcceptTransferDto {
  @ApiProperty({ type: RunnerDto, description: 'The newcomer\'s record (raceId is the transferred runner\'s)' })
  @ValidateNested() @Type(() => RunnerDto)
  runner: RunnerDto;

  @ApiPropertyOptional({ enum: ['mobile_money', 'card'] }) @IsOptional() @IsString() paymentMethod?: 'mobile_money' | 'card';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) payerPhone?: string;
}

export class DeferralDto {
  @ApiProperty({ enum: ['INJURY', 'MEDICAL', 'PREGNANCY'] }) @IsString() reason: string;
  @ApiPropertyOptional({ enum: ['mobile_money', 'card'] }) @IsOptional() @IsString() paymentMethod?: 'mobile_money' | 'card';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) payerPhone?: string;
}

// ─── Organizer: runners ───────────────────────────────────────────────────────

export class UpdateRunnerDto {
  @ApiPropertyOptional({ description: 'Bib set by hand, in the race range' })
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) bibNumber?: number;
  @ApiPropertyOptional({ enum: ['CANCELLED'] })
  @IsOptional() @IsString() status?: string;
}

export class NotifyRunnerDto {
  @ApiProperty({ enum: ['sms', 'email', 'whatsapp'] }) @IsIn(['sms', 'email', 'whatsapp']) channel: 'sms' | 'email' | 'whatsapp';

  @ApiPropertyOptional({ description: 'WhatsApp: the organizer confirms the runner agreed (asked in person); their number is then opted in' })
  @IsOptional() @IsBoolean() consent?: boolean;
}

export class NotifyMissingDto {
  @ApiProperty({ enum: ['sms', 'email', 'whatsapp', 'all'], description: '« all »: each runner on the ways they did not get it' })
  @IsIn(['sms', 'email', 'whatsapp', 'all']) channel: 'sms' | 'email' | 'whatsapp' | 'all';
  @ApiPropertyOptional({ description: 'Only this race' }) @IsOptional() @IsString() raceId?: string;
}

export class RunnerSmsDto {
  @ApiProperty({ description: 'The SMS, as typed (sent in the SMS alphabet)' })
  @IsString() @IsNotEmpty() @MaxLength(1000) message: string;
}

export class ReviewCertificateDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] }) @IsString() decision: string;
  @ApiPropertyOptional({ description: 'Required to refuse: the runner reads it' })
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

// ─── Bib pickup desk (ZCONTRÔLE) ──────────────────────────────────────────────

export class BibLookupDto {
  @ApiProperty({ description: 'Content of the runner\'s pickup QR' }) @IsString() @MaxLength(500) qrContent: string;
}

export class OfflineHandOverDto {
  @ApiProperty() @IsString() @MaxLength(60) participantId: string;
  @ApiProperty({ description: 'When the bib was handed over, by the phone\'s clock' }) @IsDateString() handedAt: string;
}

export class BibSyncDto {
  @ApiProperty({ type: [OfflineHandOverDto] })
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => OfflineHandOverDto)
  handovers: OfflineHandOverDto[];

  @ApiPropertyOptional({ description: 'The phone\'s clock when sending: corrects the hand-over times' })
  @IsOptional() @IsDateString() deviceNow?: string;
}
