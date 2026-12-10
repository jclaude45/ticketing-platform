import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PaymentService } from '../payment/payment.service';
import { RegistrationsService } from './registrations.service';
import { RunnerRequestsService } from './runner-requests.service';
import { ConfirmationJob, ExpireHoldJob, RACE_QUEUE, RaceJob, RequestDoneJob } from './race-queue';

/** Background jobs of race orders: places released after 15 minutes, confirmations sent */
@Injectable()
@Processor(RACE_QUEUE, { concurrency: 4 })
export class RaceJobsProcessor extends WorkerHost {
  private readonly logger = new Logger(RaceJobsProcessor.name);

  constructor(
    private readonly payments: PaymentService,
    private readonly registrations: RegistrationsService,
    private readonly requests: RunnerRequestsService,
  ) {
    super();
  }

  async process(job: Job) {
    switch (job.name) {
      case RaceJob.EXPIRE_HOLD:
        return this.payments.expireRaceHold((job.data as ExpireHoldJob).paymentId);
      case RaceJob.CONFIRMATION:
        return this.registrations.sendConfirmations((job.data as ConfirmationJob).participantIds, (job.data as ConfirmationJob).channels);
      case RaceJob.REQUEST_DONE:
        return this.requests.requestDone(job.data as RequestDoneJob);
      default:
        this.logger.warn(`Unknown race job ${job.name}`);
    }
  }
}
