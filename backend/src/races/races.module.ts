import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../prisma/prisma.module';
import { PaymentModule } from '../payment/payment.module';
import { CustomerModule } from '../customer/customer.module';
import { QrcodeModule } from '../qrcode/qrcode.module';
import { RacesController, PublicRacesController, RegistrationsController } from './races.controller';
import { RacesService } from './races.service';
import { RegistrationsService } from './registrations.service';
import { RaceJobsProcessor } from './race-jobs.processor';
import { RACE_QUEUE } from './race-queue';

@Module({
  imports: [PrismaModule, PaymentModule, CustomerModule, QrcodeModule, BullModule.registerQueue({ name: RACE_QUEUE })],
  controllers: [RacesController, PublicRacesController, RegistrationsController],
  providers: [RacesService, RegistrationsService, RaceJobsProcessor],
  exports: [RacesService],
})
export class RacesModule {}
