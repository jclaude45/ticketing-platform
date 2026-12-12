import { Global, Module } from '@nestjs/common';
import { KapsoWebhookController } from './kapso-webhook.controller';
import { WhatsappService } from './whatsapp.service';

@Global()
@Module({ providers: [WhatsappService], controllers: [KapsoWebhookController], exports: [WhatsappService] })
export class WhatsappModule {}
