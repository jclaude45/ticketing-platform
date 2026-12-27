import { Module, MiddlewareConsumer, NestModule, RequestMethod } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ThrottlerModule } from '@nestjs/throttler';
import { ClientIpThrottlerGuard } from './common/guards/client-ip-throttler.guard';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { EmailVerifierModule } from './common/email/email-verifier.service';
import { SmsModule } from './common/sms/sms.service';
import { WhatsappModule } from './common/whatsapp/whatsapp.module';

import configuration from './config/configuration';
import { validationSchema } from './config/validation.schema';

import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { CryptoModule } from './crypto/crypto.module';
import { QrcodeModule } from './qrcode/qrcode.module';
import { StorageModule } from './storage/storage.module';

import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { EventsModule } from './events/events.module';
import { BillingModule } from './billing/billing.module';
import { PrivacyModule } from './privacy/privacy.module';
import { CustomerModule } from './customer/customer.module';
import { PlacesModule } from './places/places.module';
import { TicketsModule } from './tickets/tickets.module';
import { ControllersModule } from './controllers-mgmt/controllers.module';
import { ValidationModule } from './validation/validation.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { AuditModule } from './audit/audit.module';
import { RealtimeModule } from './realtime/realtime.module';
import { TeamModule } from './team/team.module';
import { SubscriptionModule } from './subscription/subscription.module';
import { AdminModule } from './admin/admin.module';
import { ProjectModule } from './project/project.module';
import { CommunicationModule } from './communication/communication.module';
import { PublicModule } from './public/public.module';
import { InvitationsModule } from './invitations/invitations.module';
import { AccountModule } from './account/account.module';
import { AudienceModule } from './audience/audience.module';
import { ShopModule } from './shop/shop.module';
import { RacesModule } from './races/races.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentModule } from './payment/payment.module';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { SecurityMiddleware } from './common/middleware/security.middleware';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      validationSchema,
      cache: true,
    }),
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('redis.host') || 'localhost',
          port: config.get<number>('redis.port') || 6379,
          password: config.get<string>('redis.password') || undefined,
          db: config.get<number>('redis.db') || 0,
        },
      }),
    }),
    ScheduleModule.forRoot(),
    EmailVerifierModule,
    SmsModule,
    WhatsappModule,
    PrismaModule,
    RedisModule,
    CryptoModule,
    QrcodeModule,
    StorageModule,
    AuthModule,
    UsersModule,
    EventsModule,
    TicketsModule,
    ControllersModule,
    ValidationModule,
    AnalyticsModule,
    AuditModule,
    RealtimeModule,
    TeamModule,
    SubscriptionModule,
    AdminModule,
    ProjectModule,
    CommunicationModule,
    PublicModule,
    InvitationsModule,
    AccountModule,
    AudienceModule,
    ShopModule,
    RacesModule,
    NotificationsModule,
    PaymentModule,
    BillingModule,
    PrivacyModule,
    CustomerModule,
    PlacesModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ClientIpThrottlerGuard,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(SecurityMiddleware)
      .forRoutes({ path: '{*splat}', method: RequestMethod.ALL }); // Express 5 wildcard syntax
  }
}
