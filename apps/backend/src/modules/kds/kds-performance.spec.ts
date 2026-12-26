import { KdsService } from './kds.service';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 23, 12, minutes));

async function averageFor(times: {
  heldAt: Date | null;
  acceptedAt: Date | null;
  readyAt: Date;
}) {
  const kot = {
    stationId: 's1',
    station: { name: 'Grill' },
    createdAt: at(0),
    ...times,
  };
  const prisma = {
    kot: { findMany: jest.fn().mockResolvedValue([kot]) },
    branch: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ restaurant: { timezone: 'UTC' } }),
    },
  };
  const service = new KdsService(prisma as never, {} as never, {} as never);
  const [row] = await service.getPerformanceReport('b1');
  return row.avgMinutesToReady;
}

describe('KDS average time to ready', () => {
  it('leaves out the time a ticket spent on hold', async () => {
    expect(
      await averageFor({ heldAt: at(0), acceptedAt: at(40), readyAt: at(50) }),
    ).toBe(10);
  });

  it('still counts from creation for a ticket that was never held', async () => {
    expect(
      await averageFor({ heldAt: null, acceptedAt: at(5), readyAt: at(12) }),
    ).toBe(12);
  });

  it('uses the restaurant day, not the server day, for the date range', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const prisma = {
      kot: { findMany },
      branch: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ restaurant: { timezone: 'America/New_York' } }),
      },
    };
    const service = new KdsService(prisma as never, {} as never, {} as never);
    await service.getPerformanceReport('b1', '2026-12-22');
    const where = (
      findMany.mock.calls[0] as [
        { where: { createdAt: { gte: Date; lt: Date } } },
      ]
    )[0].where;
    // New York is UTC-5 in December, so its 22nd starts at 05:00 UTC.
    expect(where.createdAt.gte.toISOString()).toBe('2026-12-22T05:00:00.000Z');
    expect(where.createdAt.lt.toISOString()).toBe('2026-12-23T05:00:00.000Z');
  });
});
