import { Controller, Get, Post, Patch, Put, Delete, Body, Param, Req, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RacesService } from './races.service';
import { RegistrationsService } from './registrations.service';
import { CustomerGuard } from '../customer/customer.guard';
import { CreateRaceDto, RaceSettingsDto, RegisterDto, ReplaceTiersDto, UpdateRaceDto } from './dto/race.dto';

/** Organizer: races, price tiers and rules of a « Course » event. */
@ApiTags('Races')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ORGANIZER, Role.ADMIN, Role.SUPER_ADMIN)
@Controller('events/:eventId/race')
export class RacesController {
  constructor(private readonly races: RacesService) {}

  @Get()
  @ApiOperation({ summary: 'Rules and races of the event, with the places taken' })
  get(@Param('eventId') eventId: string, @CurrentUser() user: any) {
    return this.races.getForOrganizer(eventId, user.id, user.role);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Save the rules (certificate, transfer, deferral, refund, t-shirts, questions)' })
  saveSettings(@Param('eventId') eventId: string, @CurrentUser() user: any, @Body() dto: RaceSettingsDto) {
    return this.races.saveSettings(eventId, user.id, user.role, dto);
  }

  @Post('races')
  @ApiOperation({ summary: 'Add a race with its price tiers' })
  createRace(@Param('eventId') eventId: string, @CurrentUser() user: any, @Body() dto: CreateRaceDto) {
    return this.races.createRace(eventId, user.id, user.role, dto);
  }

  @Patch('races/:raceId')
  @ApiOperation({ summary: 'Update a race (the quota never goes below the places taken)' })
  updateRace(@Param('eventId') eventId: string, @Param('raceId') raceId: string, @CurrentUser() user: any, @Body() dto: UpdateRaceDto) {
    return this.races.updateRace(eventId, raceId, user.id, user.role, dto);
  }

  @Put('races/:raceId/price-tiers')
  @ApiOperation({ summary: 'Replace the price tiers of a race' })
  replaceTiers(@Param('eventId') eventId: string, @Param('raceId') raceId: string, @CurrentUser() user: any, @Body() dto: ReplaceTiersDto) {
    return this.races.replaceTiers(eventId, raceId, user.id, user.role, dto.priceTiers);
  }

  @Delete('races/:raceId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a race no runner registered to' })
  deleteRace(@Param('eventId') eventId: string, @Param('raceId') raceId: string, @CurrentUser() user: any) {
    return this.races.deleteRace(eventId, raceId, user.id, user.role);
  }
}

/** Public: the races of a « Course », as the event page shows them. */
@ApiTags('Public Ticketing')
@Controller('public/events/:eventId/races')
export class PublicRacesController {
  constructor(private readonly races: RacesService) {}

  @Get()
  @ApiOperation({ summary: 'Races with today\'s price, places left and the conditions shown before buying' })
  list(@Param('eventId') eventId: string) {
    return this.races.getPublic(eventId);
  }
}

/** Runner (a ZAYA account signed in by SMS code): registration and « Mes inscriptions ». */
@ApiTags('Races')
@UseGuards(CustomerGuard)
@Controller('customer')
export class RegistrationsController {
  constructor(private readonly registrations: RegistrationsService) {}

  @Post('events/:eventId/registrations')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Register runners (places held 15 minutes while paying; free races confirmed at once)' })
  register(@Req() req: any, @Param('eventId') eventId: string, @Body() dto: RegisterDto) {
    return this.registrations.register(req.customer, eventId, dto);
  }

  @Get('registrations')
  @ApiOperation({ summary: 'Runners registered by this account or with its number, with bib and pickup QR' })
  mine(@Req() req: any) {
    return this.registrations.mine(req.customer);
  }
}
