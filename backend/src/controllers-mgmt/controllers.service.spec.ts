import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ControllersService } from './controllers.service';

const DAY = 24 * 60 * 60 * 1000;

function setup(controller: any, opts: { rows?: any[]; user?: any } = {}) {
  const prisma: any = {
    controller: {
      findUnique: jest.fn(({ where }) =>
        Promise.resolve(where.invitationToken && controller?.invitationToken !== where.invitationToken ? null : controller),
      ),
      findFirst: jest.fn().mockResolvedValue(controller),
      update: jest.fn(({ data }) => Promise.resolve({ ...controller, ...data })),
      create: jest.fn(({ data }) => Promise.resolve({ id: 'new', ...data })),
    },
    user: {
      findUnique: jest.fn().mockResolvedValue({ firstName: 'Org', lastName: 'B' }),
      findFirst: jest.fn().mockResolvedValue(opts.user ?? null),
    },
    event: {
      count: jest.fn(({ where }) => Promise.resolve(where.id.in.length)),
      findMany: jest.fn().mockResolvedValue([{ name: 'Concert', startDate: new Date('2026-12-20T19:00:00Z'), timeZone: null }]),
    },
    controllerEvent: {
      findMany: jest.fn().mockResolvedValue(opts.rows ?? []),
      count: jest.fn().mockResolvedValue(0),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
  };
  const subscriptions: any = { assertCanAddController: jest.fn() };
  const config: any = { get: () => undefined };
  const service = new ControllersService(prisma, {} as any, {} as any, config, subscriptions);
  const mailer = { sendMail: jest.fn().mockResolvedValue({}) };
  (service as any).mailer = mailer;
  return { service, prisma, subscriptions, mailer };
}

// An invitation link works 7 days, as the e-mail says; inviting again sends a new one
describe('ControllersService invitations', () => {
  const pending = (age: number) => ({
    id: 'c1', name: 'Paul', email: 'paul@b.cd', isActive: false, invitationToken: 'tok', organizerId: 'org',
    invitedAt: new Date(Date.now() - age), organizer: { firstName: 'A', lastName: 'B' },
  });

  it('opens a link sent 6 days ago', async () => {
    const { service } = setup(pending(6 * DAY));
    await expect(service.getInvitation('tok')).resolves.toHaveProperty('email', 'paul@b.cd');
  });

  it('refuses a link older than 7 days, to read or to accept', async () => {
    const { service, prisma } = setup(pending(8 * DAY));
    await expect(service.getInvitation('tok')).rejects.toThrow(NotFoundException);
    await expect(service.acceptInvitation('tok', { password: 'Passw0rd!x' } as any)).rejects.toThrow(NotFoundException);
    expect(prisma.controller.update).not.toHaveBeenCalled();
  });

  it('sends a new link when the organizer invites a pending controller again', async () => {
    const { service, prisma, subscriptions } = setup(pending(8 * DAY));
    const res = await service.invite('org', { email: 'paul@b.cd', name: 'Paul' } as any);
    expect(res.message).toBe('Invitation sent');
    const data = prisma.controller.update.mock.calls[0][0].data;
    expect(data.invitationToken).not.toBe('tok');
    expect(Date.now() - data.invitedAt.getTime()).toBeLessThan(1000);
    expect(subscriptions.assertCanAddController).not.toHaveBeenCalled(); // already on the plan
  });
});

// One person, one controller account, on the events of several organizers
describe('ControllersService across organizers', () => {
  const active = { id: 'c1', name: 'Paul Kasa', email: 'paul@b.cd', isActive: true, invitationToken: null, organizerId: 'orgA', password: 'hash' };

  it('invites a controller of another organizer to accept the events, without creating them again', async () => {
    const { service, prisma, subscriptions, mailer } = setup(active);
    const res = await service.invite('orgB', { email: 'Paul@b.cd', name: 'Paul', eventIds: ['e1'] } as any);

    expect(res).toMatchObject({ id: 'c1', pending: true });
    expect(prisma.controller.create).not.toHaveBeenCalled();
    const created = prisma.controllerEvent.createMany.mock.calls[0][0].data;
    expect(created).toEqual([expect.objectContaining({ controllerId: 'c1', eventId: 'e1', invitationToken: expect.any(String) })]);
    expect(created[0].acceptedAt).toBeUndefined(); // not scannable before accepting
    expect(subscriptions.assertCanAddController).toHaveBeenCalledWith('orgB');
    expect(mailer.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: 'paul@b.cd' }));
    expect(mailer.sendMail.mock.calls[0][0].html).toContain('/invite/controller/' + created[0].invitationToken);
  });

  it('asks for an event when inviting someone else’s controller', async () => {
    const { service } = setup(active);
    await expect(service.invite('orgB', { email: 'paul@b.cd', name: 'Paul' } as any)).rejects.toThrow(BadRequestException);
  });

  it('adds a new event of their own organizer at once', async () => {
    const { service, prisma } = setup({ ...active, organizerId: 'orgB' });
    const res = await service.invite('orgB', { email: 'paul@b.cd', name: 'Paul', eventIds: ['e2'] } as any);

    expect(res.message).toBe('Controller added to the events');
    const created = prisma.controllerEvent.createMany.mock.calls[0][0].data;
    expect(created[0]).toMatchObject({ eventId: 'e2', acceptedAt: expect.any(Date) });
  });

  const row = (controller: any, age = DAY) => ({
    controllerId: controller.id, assignedAt: new Date(Date.now() - age), acceptedAt: null, controller,
    event: {
      id: 'e1', name: 'Concert', startDate: new Date(), venue: 'Salle', city: 'Kinshasa', organizerId: 'orgB',
      organizer: { firstName: 'Org', lastName: 'B' },
    },
  });

  it('accepts the events with one click when the person has an account', async () => {
    const { service, prisma } = setup(null, { rows: [row(active)] });
    const info = await service.getInvitation('evtok');
    expect(info).toMatchObject({ kind: 'events', needsPassword: false, organizerName: 'Org B' });

    await service.acceptInvitation('evtok', {} as any);
    expect(prisma.controllerEvent.updateMany).toHaveBeenCalledWith({
      where: { controllerId: 'c1', invitationToken: 'evtok', acceptedAt: null },
      data: { acceptedAt: expect.any(Date), invitationToken: null },
    });
    expect(prisma.controller.update.mock.calls[0][0].data).toEqual({ isActive: true, invitationToken: null });
  });

  it('asks a password from someone who never chose one', async () => {
    const noPassword = { ...active, isActive: false, password: null, invitationToken: 'acct' };
    const { service, prisma } = setup(null, { rows: [row(noPassword)] });
    await expect(service.getInvitation('evtok')).resolves.toHaveProperty('needsPassword', true);
    await expect(service.acceptInvitation('evtok', {} as any)).rejects.toThrow(BadRequestException);
    expect(prisma.controllerEvent.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an event invitation older than 7 days', async () => {
    const { service } = setup(null, { rows: [row(active, 8 * DAY)] });
    await expect(service.acceptInvitation('evtok', {} as any)).rejects.toThrow(NotFoundException);
  });
});
