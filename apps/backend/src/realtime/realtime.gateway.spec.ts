import { RealtimeGateway } from './realtime.gateway';

describe('RealtimeGateway session checks', () => {
  const user = {
    id: 'u1',
    restaurantId: 'r1',
    isActive: true,
    sessionsValidFrom: null,
  };
  const prisma = {
    user: { findUnique: jest.fn() },
    posDevice: { findUnique: jest.fn() },
  };
  const jwt = { verify: jest.fn() };
  const branchAccess = { assertAccess: jest.fn() };
  const make = () =>
    new RealtimeGateway(jwt as never, prisma as never, branchAccess as never);
  const client = (cookie = 'nodedr_session=tok') => ({
    handshake: { headers: { cookie }, query: { branchId: 'b1' } },
    data: {} as Record<string, unknown>,
    join: jest.fn(),
    disconnect: jest.fn(),
  });

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue(user);
    prisma.posDevice.findUnique.mockResolvedValue({ revokedAt: null });
    jwt.verify.mockReturnValue({ sub: 'u1', did: 'phone-1', ms: Date.now() });
  });

  it('admits a live session and remembers which phone it belongs to', async () => {
    const c = client();
    await make().handleConnection(c as never);
    expect(c.disconnect).not.toHaveBeenCalled();
    expect(c.join).toHaveBeenCalledTimes(2);
    expect(c.data.deviceId).toBe('phone-1');
  });

  it('refuses a connection from a phone the owner removed', async () => {
    prisma.posDevice.findUnique.mockResolvedValue({ revokedAt: new Date() });
    const c = client();
    await make().handleConnection(c as never);
    expect(c.disconnect).toHaveBeenCalledWith(true);
    expect(c.join).not.toHaveBeenCalled();
  });

  it('cuts an open socket once its phone is removed or its account switched off', async () => {
    const open = { data: { token: 'tok' }, disconnect: jest.fn() };
    const g = make();
    g.server = { fetchSockets: jest.fn().mockResolvedValue([open]) } as never;
    await (
      g as never as { revalidateSockets(): Promise<void> }
    ).revalidateSockets();
    expect(open.disconnect).not.toHaveBeenCalled();

    prisma.posDevice.findUnique.mockResolvedValue({ revokedAt: new Date() });
    await (
      g as never as { revalidateSockets(): Promise<void> }
    ).revalidateSockets();
    expect(open.disconnect).toHaveBeenCalledTimes(1);

    prisma.posDevice.findUnique.mockResolvedValue({ revokedAt: null });
    prisma.user.findUnique.mockResolvedValue({ ...user, isActive: false });
    await (
      g as never as { revalidateSockets(): Promise<void> }
    ).revalidateSockets();
    expect(open.disconnect).toHaveBeenCalledTimes(2);
  });

  it('closes every socket of a removed phone immediately', async () => {
    const mine = {
      data: { restaurantId: 'r1', deviceId: 'phone-1' },
      disconnect: jest.fn(),
    };
    const other = {
      data: { restaurantId: 'r1', deviceId: 'phone-2' },
      disconnect: jest.fn(),
    };
    const g = make();
    g.server = {
      fetchSockets: jest.fn().mockResolvedValue([mine, other]),
    } as never;
    await g.disconnectDevice('r1', 'phone-1');
    expect(mine.disconnect).toHaveBeenCalled();
    expect(other.disconnect).not.toHaveBeenCalled();
  });
});
