import { TurnstileService } from '../auth/turnstile.service';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../prisma/prisma.module';
import { PaymentModule } from '../payment/payment.module';
import { CustomerModule } from '../customer/customer.module';
import { QrcodeModule } from '../qrcode/qrcode.module';
import { StorageModule } from '../storage/storage.module';
import {
  RacesController, PublicRacesController, RegistrationsController, PublicRegistrationsController, RunnerRequestsController, PublicRaceLinksController, OrganizerRunnersController, BibPickupController, PublicRaceSearchController, OrganizerResultsController, PublicResultsController, RunnerReviewsController, OrganizerReviewsController, PublicReviewsController,
} from './races.controller';
import { BibPickupService } from './bib-pickup.service';
import { PublicResultsService, RaceResultsService } from './race-results.service';
import { RaceReviewsService } from './race-reviews.service';
import { RunnerRequestsService } from './runner-requests.service';
import { OrganizerRunnersService } from './organizer-runners.service';
import { PrivateFilesService } from './private-files';
import { RaceNotifier } from './race-notifier';
import { RacesService } from './races.service';
import { RegistrationsService } from './registrations.service';
import { RaceJobsProcessor } from './race-jobs.processor';
import { RACE_QUEUE } from './race-queue';
import { SubscriptionModule } from '../subscription/subscription.module';

@Module({
  imports: [PrismaModule, SubscriptionModule, PaymentModule, CustomerModule, QrcodeModule, StorageModule, BullModule.registerQueue({ name: RACE_QUEUE })],
  controllers: [RacesController, PublicRacesController, RegistrationsController, PublicRegistrationsController, RunnerRequestsController, PublicRaceLinksController, OrganizerRunnersController, BibPickupController, PublicRaceSearchController, OrganizerResultsController, PublicResultsController, RunnerReviewsController, OrganizerReviewsController, PublicReviewsController],
  providers: [BibPickupService, RaceResultsService, PublicResultsService, RaceReviewsService, RacesService, RegistrationsService, RunnerRequestsService, OrganizerRunnersService, PrivateFilesService, RaceNotifier, RaceJobsProcessor, TurnstileService],
  exports: [RacesService],
})
export class RacesModule {}
