import {
  Controller, Get, Post, Patch, Put, Delete, Body, Param, Query, Req, Res, UseGuards, UseInterceptors, UploadedFile, HttpCode, HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { Response } from 'express';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { CertificateStatus, ParticipantStatus, ReviewStatus, Role } from '@prisma/client';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RacesService } from './races.service';
import { RegistrationsService } from './registrations.service';
import { TurnstileService } from '../auth/turnstile.service';
import { clientIp } from '../common/client-ip';
import { RunnerRequestsService } from './runner-requests.service';
import { OrganizerRunnersService } from './organizer-runners.service';
import { MAX_RUNNER_FILE } from './private-files';
import { BibPickupService } from './bib-pickup.service';
import { PublicResultsService, RaceResultsService, ResultsSettingsDto } from './race-results.service';
import { MAX_RESULTS_BYTES } from './race-results';
import { ModerateReviewDto, RaceReviewsService, ReviewDto } from './race-reviews.service';
import { ControllerAccess } from '../common/decorators/controller-access.decorator';
import { CustomerGuard } from '../customer/customer.guard';
import {
  AcceptTransferDto, BibLookupDto, BibSyncDto, CreateRaceDto, DeferralDto, RaceSettingsDto, RaceRegisterDto, ReplaceTiersDto, ReviewCertificateDto,
  StartTransferDto, UpdateRaceDto, UpdateRunnerDto, NotifyRunnerDto, NotifyMissingDto, RunnerSmsDto,
} from './dto/race.dto';

/** A runner's file (PDF, JPG, PNG), kept in memory: checked then stored privately */
const runnerFile = (field: string) => FileInterceptor(field, { storage: memoryStorage(), limits: { fileSize: MAX_RUNNER_FILE, files: 1 } });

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

  @Post('races/:raceId/track')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('gpx', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiOperation({ summary: 'The race\'s course from a GPX file (map and elevation profile)' })
  saveTrack(@Param('eventId') eventId: string, @Param('raceId') raceId: string, @CurrentUser() user: any, @UploadedFile() gpx: Express.Multer.File) {
    return this.races.saveTrack(eventId, raceId, user.id, user.role, gpx);
  }

  @Delete('races/:raceId/track')
  @ApiOperation({ summary: 'Remove the race\'s course' })
  deleteTrack(@Param('eventId') eventId: string, @Param('raceId') raceId: string, @CurrentUser() user: any) {
    return this.races.deleteTrack(eventId, raceId, user.id, user.role);
  }

  @Post('gallery')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('photo', { storage: memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiOperation({ summary: 'Add a photo to the race page (12 at most)' })
  addPhoto(@Param('eventId') eventId: string, @CurrentUser() user: any, @UploadedFile() photo: Express.Multer.File) {
    return this.races.addPhoto(eventId, user.id, user.role, photo);
  }

  @Delete('gallery')
  @ApiOperation({ summary: 'Remove a photo of the race page' })
  removePhoto(@Param('eventId') eventId: string, @CurrentUser() user: any, @Query('url') url: string) {
    return this.races.removePhoto(eventId, user.id, user.role, url);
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

  @Get('related')
  @ApiOperation({ summary: 'The organizer\'s other upcoming races, and similar ones (same city or distance)' })
  related(@Param('eventId') eventId: string) {
    return this.races.related(eventId);
  }
}

/** Public: the published results of a « Course », and the finishers' certificates. */
@ApiTags('Public Ticketing')
@Controller('public/events/:eventId/results')
export class PublicResultsController {
  constructor(private readonly results: PublicResultsService) {}

  @Get()
  @ApiOperation({ summary: 'A race\'s published results by rank (100 a page), searched by name or bib' })
  list(@Param('eventId') eventId: string, @Query('raceId') raceId?: string, @Query('q') q?: string, @Query('page') page?: string) {
    return this.results.list(eventId, raceId || undefined, q?.slice(0, 80), Number(page) || 1);
  }

  @Get(':resultId/certificate.pdf')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Finisher certificate (PDF) of an arrived runner' })
  async certificate(@Param('eventId') eventId: string, @Param('resultId') resultId: string, @Res() res: Response) {
    const { pdf, fileName } = await this.results.certificate(eventId, resultId);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
    res.send(pdf);
  }
}

/** Runner: their review of a race they finished (shown once the organizer approves it). */
@ApiTags('Races')
@UseGuards(CustomerGuard)
@Controller('customer')
export class RunnerReviewsController {
  constructor(private readonly reviews: RaceReviewsService) {}

  @Put('registrations/:id/review')
  @ApiOperation({ summary: 'Leave or change the review (arrived runners only): back to the organizer for approval' })
  submit(@Req() req: any, @Param('id') id: string, @Body() dto: ReviewDto) {
    return this.reviews.submit(req.customer, id, dto);
  }

  @Delete('registrations/:id/review')
  @ApiOperation({ summary: 'Remove the review' })
  remove(@Req() req: any, @Param('id') id: string) {
    return this.reviews.remove(req.customer, id);
  }
}

/** Organizer: the runners' reviews, approved or refused before they are shown. */
@ApiTags('Races')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ORGANIZER, Role.ADMIN, Role.SUPER_ADMIN)
@Controller('events/:eventId/race/reviews')
export class OrganizerReviewsController {
  constructor(private readonly reviews: RaceReviewsService) {}

  @Get()
  @ApiOperation({ summary: 'Reviews, the ones waiting for moderation first' })
  list(@Param('eventId') eventId: string, @CurrentUser() user: any, @Query('status') status?: ReviewStatus) {
    return this.reviews.list(eventId, user.id, user.role, Object.values(ReviewStatus).includes(status as ReviewStatus) ? status : undefined);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Approve a review (it is published) or refuse it, with a reason for the runner' })
  moderate(@Param('eventId') eventId: string, @Param('id') id: string, @CurrentUser() user: any, @Body() dto: ModerateReviewDto) {
    return this.reviews.moderate(eventId, id, user.id, user.role, dto);
  }
}

/** Public: the approved reviews of a « Course ». */
@ApiTags('Public Ticketing')
@Controller('public/events/:eventId/reviews')
export class PublicReviewsController {
  constructor(private readonly reviews: RaceReviewsService) {}

  @Get()
  @ApiOperation({ summary: 'Approved reviews (50 latest) and the average rating' })
  list(@Param('eventId') eventId: string) {
    return this.reviews.published(eventId);
  }
}

/** Public: the « Courses » section of zaya.live. */
@ApiTags('Public Ticketing')
@Controller('public/races')
export class PublicRaceSearchController {
  constructor(private readonly races: RacesService) {}

  @Get()
  @ApiOperation({ summary: 'Upcoming races filtered by distance, surface, month (YYYY-MM) and city, by date' })
  search(
    @Query('distance') distance?: string,
    @Query('surface') surface?: string,
    @Query('month') month?: string,
    @Query('city') city?: string,
    @Query('ids') ids?: string,
  ) {
    return this.races.search({
      distance: distance || undefined,
      surface: surface || undefined,
      month: /^\d{4}-\d{2}$/.test(month ?? '') ? month : undefined,
      city: city?.trim() || undefined,
      // The visitor's favourites (kept on their device)
      ids: ids ? ids.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100) : undefined,
    });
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
  register(@Req() req: any, @Param('eventId') eventId: string, @Body() dto: RaceRegisterDto) {
    return this.registrations.register(req.customer, eventId, dto);
  }

  @Get('registrations')
  @ApiOperation({ summary: 'Runners registered by this account or with its number, with bib and pickup QR' })
  mine(@Req() req: any) {
    return this.registrations.mine(req.customer);
  }
}

/** Registration without an account: no SMS code, the bibs are found later by signing in with the first runner's number. */
@ApiTags('Races')
@Controller('public')
export class PublicRegistrationsController {
  constructor(private readonly registrations: RegistrationsService, private readonly turnstile: TurnstileService) {}

  @Post('events/:eventId/registrations')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Register runners without signing in (the order goes to the first runner\'s number)' })
  async register(@Req() req: any, @Param('eventId') eventId: string, @Body() dto: RaceRegisterDto) {
    // No account and no SMS code here: robots are stopped by the anti-robot check
    await this.turnstile.verify(dto.captcha, clientIp(req));
    const { captcha, ...registration } = dto;
    return this.registrations.registerWithoutAccount(eventId, registration);
  }
}

/** Runner, after registering: certificate, asked files, transfer, deferral, waiting list. */
@ApiTags('Races')
@UseGuards(CustomerGuard)
@Controller('customer')
export class RunnerRequestsController {
  constructor(private readonly requests: RunnerRequestsService) {}

  @Post('registrations/:id/certificate')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(runnerFile('file'))
  @ApiOperation({ summary: 'Send (or send again) the medical certificate: PDF, JPG or PNG, 5 MB at most' })
  certificate(@Req() req: any, @Param('id') id: string, @UploadedFile() file: Express.Multer.File) {
    return this.requests.uploadCertificate(req.customer, id, file);
  }

  @Post('registrations/:id/files/:fieldId')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(runnerFile('file'))
  @ApiOperation({ summary: 'File asked by an organizer question' })
  answerFile(@Req() req: any, @Param('id') id: string, @Param('fieldId') fieldId: string, @UploadedFile() file: Express.Multer.File) {
    return this.requests.uploadAnswerFile(req.customer, id, fieldId, file);
  }

  @Post('registrations/:id/transfer')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hand the bib to someone (link sent by e-mail or SMS)' })
  startTransfer(@Req() req: any, @Param('id') id: string, @Body() dto: StartTransferDto) {
    return this.requests.startTransfer(req.customer, id, dto);
  }

  @Delete('registrations/:id/transfer')
  @ApiOperation({ summary: 'Cancel a transfer not taken yet' })
  cancelTransfer(@Req() req: any, @Param('id') id: string) {
    return this.requests.cancelTransfer(req.customer, id);
  }

  @Post('race-transfers/:token/accept')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @ApiOperation({ summary: 'Take a bib: own record, then the fee (or at once without fee)' })
  acceptTransfer(@Req() req: any, @Param('token') token: string, @Body() dto: AcceptTransferDto) {
    return this.requests.acceptTransfer(req.customer, token, dto.runner, dto);
  }

  @Post('registrations/:id/deferral')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(runnerFile('proof'))
  @ApiOperation({ summary: 'Defer with a proof (injury, medical reason, pregnancy): the place is freed' })
  deferral(@Req() req: any, @Param('id') id: string, @Body() dto: DeferralDto, @UploadedFile() proof: Express.Multer.File) {
    return this.requests.requestDeferral(req.customer, id, dto.reason, dto, proof);
  }

  @Post('races/:raceId/waitlist')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Join the waiting list of a full race' })
  joinWaitlist(@Req() req: any, @Param('raceId') raceId: string) {
    return this.requests.joinWaitlist(req.customer, raceId);
  }

  @Delete('races/:raceId/waitlist')
  @ApiOperation({ summary: 'Leave the waiting list (an invitation passes to the next one)' })
  leaveWaitlist(@Req() req: any, @Param('raceId') raceId: string) {
    return this.requests.leaveWaitlist(req.customer, raceId);
  }
}

/** Public: what a transfer or waiting-list link shows before signing in. */
@ApiTags('Public Ticketing')
@Controller('public')
export class PublicRaceLinksController {
  constructor(
    private readonly requests: RunnerRequestsService,
    private readonly registrations: RegistrationsService,
  ) {}

  /** A runner's registration from their personal link (zaya.live/r/…), without signing in */
  @Get('registrations/:token')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  registration(@Param('token') token: string) {
    return this.registrations.byLink(token);
  }

  @Get('race-transfers/:token')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  transfer(@Param('token') token: string) {
    return this.requests.transferInfo(token);
  }

  @Get('race-waitlist/:token')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  waitlist(@Param('token') token: string) {
    return this.requests.waitlistInvitation(token);
  }
}

/** Organizer: runners of a « Course », their certificates, the timing export and the race dashboard. */
@ApiTags('Races')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ORGANIZER, Role.ADMIN, Role.SUPER_ADMIN)
@Controller('events/:eventId/race')
export class OrganizerRunnersController {
  constructor(private readonly runners: OrganizerRunnersService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Runners against the quota, takings, certificates to check, bibs handed over' })
  dashboard(@Param('eventId') eventId: string, @CurrentUser() user: any) {
    return this.runners.dashboard(eventId, user.id, user.role);
  }

  @Get('runners')
  @ApiOperation({ summary: 'Runners, filtered by race, status, certificate, bib handed over, or searched' })
  list(
    @Param('eventId') eventId: string,
    @CurrentUser() user: any,
    @Query('raceId') raceId?: string,
    @Query('status') status?: ParticipantStatus,
    @Query('certificate') certificate?: CertificateStatus,
    @Query('pickedUp') pickedUp?: 'yes' | 'no',
    @Query('missing') missing?: 'sms' | 'email' | 'whatsapp',
    @Query('q') q?: string,
    @Query('page') page?: number,
    @Query('limit') limit?: number,
  ) {
    return this.runners.list(eventId, user.id, user.role, { raceId, status, certificate, pickedUp, missing, q, page, limit });
  }

  @Get('runners/export/timing.csv')
  @ApiOperation({ summary: 'Timing export (bib, names, sex, birth date, nationality, club, race)' })
  async timing(@Param('eventId') eventId: string, @CurrentUser() user: any, @Res() res: Response) {
    const csv = await this.runners.timingCsv(eventId, user.id, user.role);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${csv.fileName}"`);
    res.send(csv.content);
  }

  @Post('runners/notify-missing')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @ApiOperation({ summary: 'Send the confirmation this way to the confirmed runners who did not get it yet' })
  notifyMissing(@Param('eventId') eventId: string, @CurrentUser() user: any, @Body() dto: NotifyMissingDto) {
    return this.runners.notifyMissing(eventId, user.id, user.role, dto.channel, dto.raceId);
  }

  @Post('runners/:id/notify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Send a runner their confirmation again (SMS, e-mail or WhatsApp)' })
  notifyRunner(@Param('eventId') eventId: string, @Param('id') id: string, @CurrentUser() user: any, @Body() dto: NotifyRunnerDto) {
    return this.runners.notifyRunner(eventId, id, user.id, user.role, dto.channel, dto.consent === true);
  }

  @Post('runners/:id/sms')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @ApiOperation({ summary: 'An SMS of the organizer to one runner' })
  smsRunner(@Param('eventId') eventId: string, @Param('id') id: string, @CurrentUser() user: any, @Body() dto: RunnerSmsDto) {
    return this.runners.smsRunner(eventId, id, user.id, user.role, dto.message);
  }

  @Get('runners/:id')
  @ApiOperation({ summary: 'A runner\'s record with its history' })
  detail(@Param('eventId') eventId: string, @Param('id') id: string, @CurrentUser() user: any) {
    return this.runners.detail(eventId, id, user.id, user.role);
  }

  @Patch('runners/:id')
  @ApiOperation({ summary: 'Set the bib by hand, or cancel the runner' })
  update(@Param('eventId') eventId: string, @Param('id') id: string, @CurrentUser() user: any, @Body() dto: UpdateRunnerDto) {
    return this.runners.update(eventId, id, user.id, user.role, dto);
  }

  @Patch('runners/:id/certificate')
  @ApiOperation({ summary: 'Validate the certificate, or refuse it with a reason' })
  review(@Param('eventId') eventId: string, @Param('id') id: string, @CurrentUser() user: any, @Body() dto: ReviewCertificateDto) {
    return this.runners.reviewCertificate(eventId, id, user.id, user.role, dto.decision, dto.reason);
  }

  @Get('runners/:id/files/:kind')
  @ApiOperation({ summary: 'A runner\'s file: certificate, deferral, or answer-<question id>' })
  async file(@Param('eventId') eventId: string, @Param('id') id: string, @Param('kind') kind: string, @CurrentUser() user: any, @Res() res: Response) {
    const f = await this.runners.file(eventId, id, user.id, user.role, kind);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${f.name}"`);
    // Health data: never kept by a browser or a proxy
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.buffer);
  }
}

/** Organizer: the race's results, imported from the timer's CSV, ranked, then published. */
@ApiTags('Races')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ORGANIZER, Role.ADMIN, Role.SUPER_ADMIN)
@Controller('events/:eventId/race/results')
export class OrganizerResultsController {
  constructor(private readonly results: RaceResultsService) {}

  @Get()
  @ApiOperation({ summary: 'Results by rank, per race, searched by name or bib; the rankings settings' })
  list(@Param('eventId') eventId: string, @CurrentUser() user: any, @Query('raceId') raceId?: string, @Query('q') q?: string) {
    return this.results.list(eventId, user.id, user.role, raceId, q);
  }

  @Post('import')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'The timer\'s CSV (bib, official time, net time, status): lines in error reported, the others saved' })
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_RESULTS_BYTES, files: 1 } }))
  import(@Param('eventId') eventId: string, @CurrentUser() user: any, @UploadedFile() file: Express.Multer.File) {
    return this.results.importCsv(eventId, user.id, user.role, file);
  }

  @Put('settings')
  @ApiOperation({ summary: 'Age categories, ranking time (official or net), publication' })
  settings(@Param('eventId') eventId: string, @CurrentUser() user: any, @Body() dto: ResultsSettingsDto) {
    return this.results.settings(eventId, user.id, user.role, dto);
  }

  @Delete()
  @ApiOperation({ summary: 'Remove the results of a race (or all), before importing a corrected file' })
  clear(@Param('eventId') eventId: string, @CurrentUser() user: any, @Query('raceId') raceId?: string) {
    return this.results.clear(eventId, user.id, user.role, raceId);
  }
}

/** Controller (ZCONTRÔLE): the bib pickup desk of a « Course » they are assigned to. */
@ApiTags('Controller space')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@ControllerAccess()
@Roles(Role.CONTROLLER)
@Controller('controller-space/events/:eventId/bibs')
export class BibPickupController {
  constructor(private readonly desk: BibPickupService) {}

  @Get()
  @ApiOperation({ summary: 'Confirmed runners of the race, for the desk without network' })
  pack(@Param('eventId') eventId: string, @CurrentUser('id') controllerId: string) {
    return this.desk.pack(controllerId, eventId);
  }

  @Post('lookup')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'The runner of a pickup QR, and whether the bib may be handed over' })
  lookup(@Param('eventId') eventId: string, @CurrentUser('id') controllerId: string, @Body() dto: BibLookupDto) {
    return this.desk.lookup(controllerId, eventId, dto.qrContent);
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hand-overs made without network' })
  sync(@Param('eventId') eventId: string, @CurrentUser('id') controllerId: string, @Body() dto: BibSyncDto) {
    return this.desk.sync(controllerId, eventId, dto.handovers, dto.deviceNow);
  }

  @Post(':participantId/hand-over')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: '« Remis »: the bib is handed over (once)' })
  handOver(@Param('eventId') eventId: string, @Param('participantId') participantId: string, @CurrentUser('id') controllerId: string) {
    return this.desk.handOver(controllerId, eventId, participantId);
  }
}
