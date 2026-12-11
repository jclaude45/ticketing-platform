import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { SmsService } from '../common/sms/sms.service';
import { PrismaService } from '../prisma/prisma.service';

/** E-mails and SMS of the races module (transactional: addresses typed by the runners themselves) */
@Injectable()
export class RaceNotifier {
  private readonly logger = new Logger(RaceNotifier.name);
  private readonly mailer: nodemailer.Transporter | null = null;
  readonly site: string;

  constructor(private readonly config: ConfigService, private readonly sms: SmsService, @Optional() private readonly prisma?: PrismaService) {
    const host = this.config.get<string>('email.host');
    const user = this.config.get<string>('email.user');
    if (host && user) {
      this.mailer = nodemailer.createTransport({
        host,
        port: this.config.get<number>('email.port') ?? 587,
        secure: this.config.get<boolean>('email.secure') ?? false,
        auth: { user, pass: this.config.get<string>('email.password') },
      });
    }
    this.site = (this.config.get<string>('frontend.publicUrl') || 'https://zaya.live').replace(/\/$/, '');
  }

  /** Sends an e-mail; false when it could not leave (logged, never thrown) */
  async mail(to: string, subject: string, html: string, text: string): Promise<boolean> {
    if (!this.mailer || !to?.trim()) return false;
    // Never to an address that bounced or complained (bounces got ZAYA's mail suspended)
    const suppressed = await this.prisma?.emailSuppression.findUnique({ where: { email: to.trim().toLowerCase() }, select: { email: true } }).catch(() => null);
    if (suppressed) return false;
    try {
      await this.mailer.sendMail({ from: this.config.get<string>('email.from'), to, subject, html, text });
      return true;
    } catch (err) {
      this.logger.warn(`Race e-mail « ${subject} » not sent: ${(err as Error).message}`);
      return false;
    }
  }

  /** Sends an SMS to a stored number (243… or +…); false when SMS are off or it failed */
  async text(phone: string, message: string): Promise<boolean> {
    if (!this.sms.enabled || !phone) return false;
    try {
      await this.sms.send(phone.startsWith('+') ? phone : `+${phone}`, message);
      return true;
    } catch (err) {
      this.logger.warn(`Race SMS not sent: ${(err as Error).message}`);
      return false;
    }
  }
}
