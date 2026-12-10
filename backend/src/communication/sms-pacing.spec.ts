import { CampaignType, EventType, NotificationChannel, RecipientStatus } from '@prisma/client';
import { CommunicationService } from './communication.service';
import { SmsUnavailableError } from '../common/sms/sms.service';

// The SMS gateway takes about 60 requests a minute: an SMS campaign goes one at a time, a
// second apart, and a « too many requests » waits and goes on instead of stopping the send
describe('SMS campaign pacing', () => {
  function setup(send: jest.Mock) {
    const statuses = new Map<string, RecipientStatus>();
    const prisma: any = {
      campaignRecipient: {
        update: jest.fn(async ({ where, data }) => statuses.set(where.id, data.status)),
        groupBy: jest.fn(async () => {
          const count = (s: RecipientStatus) => [...statuses.values()].filter((x) => x === s).length;
          return [RecipientStatus.SENT, RecipientStatus.FAILED].map((status): any => ({ status, _count: { status: count(status) } }))
            .concat([{ status: RecipientStatus.PENDING, _count: { status: 25 - statuses.size } }]);
        }),
      },
      notificationCampaign: { update: jest.fn() },
    };
    const config: any = { get: () => undefined };
    const sms: any = { enabled: true, send };
    const service = new CommunicationService(prisma, config, {} as any, {} as any, { enabled: false } as any, sms);
    const pauses: number[] = [];
    jest.spyOn(service, 'pause').mockImplementation(async (ms) => { pauses.push(ms); });
    jest.spyOn(service as any, 'importedAllowance').mockResolvedValue(0);
    jest.spyOn(service as any, 'reputationProblem').mockResolvedValue(null);
    jest.spyOn(service as any, 'render').mockReturnValue({ body: 'Bonjour' });
    const campaign = {
      id: 'c1', eventId: 'e1', name: 'Coureurs', channel: NotificationChannel.SMS, type: CampaignType.CUSTOM,
      event: { organizerId: 'o1', type: EventType.CONCERT, startDate: new Date(), timeZone: 'Africa/Kinshasa' },
    };
    const recipients = Array.from({ length: 25 }, (_, i) => ({ id: `r${i}`, phone: `24381000${String(i).padStart(4, '0')}`, status: RecipientStatus.PENDING, imported: false }));
    return { service, prisma, pauses, campaign, recipients, statuses };
  }

  it('sends one at a time with a pause in between, and goes on after a « too many requests »', async () => {
    let calls = 0;
    const order: number[] = [];
    const send = jest.fn(async () => {
      calls++;
      order.push(calls);
      if (calls === 11) throw new SmsUnavailableError('Trop d’envois SMS en même temps', 60_000);
    });
    const { service, pauses, campaign, recipients, statuses, prisma } = setup(send);
    await (service as any).dispatchCampaign(campaign, recipients);

    expect([...statuses.values()].filter((s) => s === RecipientStatus.SENT)).toHaveLength(25);
    expect(send).toHaveBeenCalledTimes(26); // the 11th went again after the pause
    expect(pauses.filter((p) => p === 60_000)).toHaveLength(1);
    expect(pauses.filter((p) => p === 1100)).toHaveLength(24);
    expect(prisma.notificationCampaign.update).toHaveBeenLastCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'SENT' }) }));
  });

  it('stops (the others stay pending) when the credits are out or the gateway keeps refusing', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValue(new SmsUnavailableError('Crédits SMS épuisés'));
    const { service, statuses, campaign, recipients } = setup(send);
    await (service as any).dispatchCampaign(campaign, recipients);
    expect([...statuses.values()]).toEqual([RecipientStatus.SENT]);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
