/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- jest mock calls are untyped by design */
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { WebhooksService } from './webhooks.service';

describe('webhooks owned by an integration key', () => {
  const prisma = {
    webhookEndpoint: {
      count: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'w1' }),
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
      delete: jest.fn(),
    },
    webhookDelivery: { createMany: jest.fn() },
  };
  const svc = new WebhooksService(
    prisma as never,
    { get: () => 'k'.repeat(32), getOrThrow: () => 'k'.repeat(32) } as never,
  );
  beforeEach(() => jest.clearAllMocks());

  it('pins the subscription to the key and its location', async () => {
    prisma.webhookEndpoint.count.mockResolvedValue(0);
    jest
      .spyOn(svc as never, 'assertUrl' as never)
      .mockResolvedValue(undefined as never);
    await svc.createForKey(
      { id: 'k1', restaurantId: 'r1', branchId: 'b1', scopes: ['orders:read'] },
      { url: 'https://x.test/h', events: ['order.ready'] },
    );
    expect(prisma.webhookEndpoint.create.mock.calls[0][0].data).toMatchObject({
      restaurantId: 'r1',
      integrationKeyId: 'k1',
      branchId: 'b1',
    });
  });

  it('caps how many a key can hold', async () => {
    prisma.webhookEndpoint.count.mockResolvedValue(10);
    await expect(
      svc.createForKey(
        {
          id: 'k1',
          restaurantId: 'r1',
          branchId: null,
          scopes: ['orders:read'],
        },
        { url: 'https://x.test/h', events: ['order.ready'] },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('only deletes its own', async () => {
    prisma.webhookEndpoint.findFirst.mockResolvedValue(null);
    await expect(
      svc.removeForKey('k1', 'someone-elses'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.webhookEndpoint.findFirst.mock.calls[0][0].where).toEqual({
      id: 'someone-elses',
      integrationKeyId: 'k1',
    });
    expect(prisma.webhookEndpoint.delete).not.toHaveBeenCalled();
  });

  it('delivers only to subscriptions for that location', async () => {
    await svc.emit('r1', 'order.ready', { branchId: 'b2' });
    const where = prisma.webhookEndpoint.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"branchId":"b2"');
  });

  it('refuses events the key scopes do not cover, and campaign.message always', async () => {
    const key = {
      id: 'k1',
      restaurantId: 'r1',
      branchId: null,
      scopes: ['webhooks:manage'],
    };
    for (const events of [
      ['reservation.created'],
      ['order.created'],
      ['campaign.message'],
    ]) {
      await expect(
        svc.createForKey(key, { url: 'https://x.test/h', events }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    }
    await expect(
      svc.createForKey(
        { ...key, scopes: ['orders:read', 'reservations:read'] },
        { url: 'https://x.test/h', events: ['campaign.message'] },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.webhookEndpoint.create).not.toHaveBeenCalled();
  });

  describe('delivery to key-made endpoints', () => {
    const live: { revokedAt: Date | null; expiresAt: Date | null } = {
      revokedAt: null,
      expiresAt: null,
    };
    const ep = (
      id: string,
      scopes: string[],
      over: Partial<typeof live> = {},
    ) => ({
      id,
      integrationKeyId: `key-${id}`,
      integrationKey: { scopes, ...live, ...over },
    });
    const sent = () =>
      (prisma.webhookDelivery.createMany.mock.calls[0]?.[0].data ?? []) as {
        endpointId: string;
        payload: { data: Record<string, unknown> };
      }[];

    it('drops phone and address unless the key has orders:read_customer', async () => {
      prisma.webhookEndpoint.findMany.mockResolvedValue([
        ep('plain', ['orders:read']),
        ep('pii', ['orders:read', 'orders:read_customer']),
        { id: 'admin', integrationKeyId: null, integrationKey: null },
      ]);
      await svc.emit('r1', 'order.created', {
        branchId: 'b1',
        orderId: 'o1',
        deliveryPhone: '+15550100',
        deliveryAddress: '1 Main St',
      });
      const by = Object.fromEntries(sent().map((d) => [d.endpointId, d]));
      expect(by.plain.payload.data).toEqual({ branchId: 'b1', orderId: 'o1' });
      expect(by.pii.payload.data.deliveryPhone).toBe('+15550100');
      expect(by.admin.payload.data.deliveryAddress).toBe('1 Main St');
    });

    it('never gives a key a booking phone, nor the name of a walk-in booking', async () => {
      prisma.webhookEndpoint.findMany.mockResolvedValue([
        ep('r', ['reservations:read', 'orders:read_customer']),
      ]);
      await svc.emit('r1', 'reservation.created', {
        branchId: 'b1',
        customerName: 'Ann',
        phone: '+15550100',
        channel: 'STAFF',
      });
      expect(sent()[0].payload.data).toEqual({
        branchId: 'b1',
        channel: 'STAFF',
      });
    });

    it('sends nothing to an expired or revoked key, nor for an event its scopes do not cover', async () => {
      prisma.webhookEndpoint.findMany.mockResolvedValue([
        ep('expired', ['reservations:read'], {
          expiresAt: new Date(Date.now() - 1000),
        }),
        ep('revoked', ['reservations:read'], { revokedAt: new Date() }),
        ep('noscope', ['webhooks:manage']),
      ]);
      await svc.emit('r1', 'reservation.created', { branchId: 'b1' });
      expect(prisma.webhookDelivery.createMany).not.toHaveBeenCalled();
    });

    it('never sends campaign.message to a key-made endpoint', async () => {
      prisma.webhookEndpoint.findMany.mockResolvedValue([
        ep('k', ['orders:read', 'reservations:read', 'orders:read_customer']),
      ]);
      await svc.emit('r1', 'campaign.message', { to: '+15550100' });
      expect(prisma.webhookDelivery.createMany).not.toHaveBeenCalled();
    });
  });
});
