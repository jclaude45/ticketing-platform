import { NotificationsModule } from '../notifications/notifications.module';
import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { RACE_QUEUE } from '../races/race-queue';
import { PaymentController } from './payment.controller';
import { TurnstileService } from '../auth/turnstile.service';
import { PaymentService } from './payment.service';
import { FlexPayWebhookGuard } from './flexpay-webhook.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { TicketsModule } from '../tickets/tickets.module';
import { PublicModule } from '../public/public.module';
import { ShopModule } from '../shop/shop.module';

@Module({
  imports: [PrismaModule, TicketsModule, PublicModule, ShopModule, NotificationsModule, BullModule.registerQueue({ name: RACE_QUEUE })],
  controllers: [PaymentController],
  providers: [PaymentService, FlexPayWebhookGuard, TurnstileService],
  exports: [PaymentService],
})
export class PaymentModule {}
