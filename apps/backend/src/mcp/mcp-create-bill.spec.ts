import type { SessionUser } from '@nodedr-restaurant/types';
import { Args, errorResult } from './mcp-core';
import { McpOrderTools } from './mcp-order-tools';

describe('MCP create_bill', () => {
  const stored = new Map<string, { id: string; clientRequestHash: string }>();
  let status = 'OPEN';
  const prisma = {
    branch: {
      findMany: jest.fn().mockResolvedValue([{ id: 'b1', name: 'Main' }]),
    },
    order: {
      findFirst: jest.fn(({ where }: { where: { clientRequestId: string } }) =>
        Promise.resolve(stored.get(where.clientRequestId) ?? null),
      ),
    },
  };
  const orders = {
    createOrder: jest.fn(
      (
        _b: string,
        _u: string,
        _d: unknown,
        o: { clientRequestId: string; clientRequestHash: string },
      ) => {
        stored.set(o.clientRequestId, {
          id: 'o1',
          clientRequestHash: o.clientRequestHash,
        });
        return Promise.resolve({ id: 'o1' });
      },
    ),
    previewBill: jest.fn(() =>
      Promise.resolve({ status, balanceDue: status === 'OPEN' ? 250 : 0 }),
    ),
    checkout: jest.fn(() => {
      status = 'PAID';
      return Promise.resolve({});
    }),
    getOrder: jest.fn().mockResolvedValue({ orderNumber: 7, items: [] }),
  };
  const menu = {
    listItems: jest.fn().mockResolvedValue([
      { id: 'm1', name: 'Masala Dosa', isActive: true },
      { id: 'm2', name: 'Coffee', isActive: true },
      { id: 'm3', name: 'Cold Coffee', isActive: true },
    ]),
  };
  const tools = new McpOrderTools(
    { assertAccess: jest.fn() } as never,
    orders as never,
    {} as never,
    {} as never,
    menu as never,
    {} as never,
    prisma as never,
  );
  const run = async (
    args: Record<string, unknown>,
    permissions = ['orders.create', 'bills.print'],
  ) => {
    const actor = {
      id: 'u1',
      restaurantId: 'r1',
      roleName: 'CASHIER',
      permissions,
    } as unknown as SessionUser;
    const tool = tools.defs(actor).find((t) => t.name === 'create_bill')!;
    try {
      return await tool.handler(new Args(args));
    } catch (err) {
      return errorResult(err);
    }
  };
  const sale = {
    requestId: 'sale-0001',
    items: [{ name: ' masala  DOSA ', quantity: 2 }],
  };
  const paid = { ...sale, paymentMethod: 'UPI', confirm: true };
  const text = (r: unknown) => JSON.stringify(r);

  beforeEach(() => {
    jest.clearAllMocks();
    stored.clear();
    status = 'OPEN';
  });

  it('makes an unpaid bill from a dish name', async () => {
    const result = await run(sale);
    expect(result.isError).toBeUndefined();
    const dto = orders.createOrder.mock.calls[0][2] as {
      type: string;
      items: { menuItemId: string; quantity: number }[];
    };
    expect(dto.type).toBe('TAKEAWAY');
    expect(dto.items[0]).toMatchObject({ menuItemId: 'm1', quantity: 2 });
    expect(orders.checkout).not.toHaveBeenCalled();
  });

  it('takes the server-priced balance once, and a retry charges nothing', async () => {
    await run(paid);
    const again = await run(paid);
    expect(orders.createOrder).toHaveBeenCalledTimes(1);
    expect(orders.checkout).toHaveBeenCalledTimes(1);
    const dto = (orders.checkout.mock.calls[0] as unknown[])[3];
    expect(dto).toMatchObject({ payments: [{ method: 'UPI', amount: 250 }] });
    expect(text(again)).toContain('alreadyExisted\\":true');
  });

  it('refuses a reused requestId for a different sale', async () => {
    await run(sale);
    const other = await run({
      ...paid,
      items: [{ name: 'Coffee', quantity: 1 }],
    });
    expect(text(other)).toContain('already used');
    expect(orders.checkout).not.toHaveBeenCalled();
  });

  it('creates nothing when payment is unconfirmed or not permitted', async () => {
    expect((await run({ ...sale, paymentMethod: 'CASH' })).isError).toBe(true);
    expect((await run(paid, ['orders.create'])).isError).toBe(true);
    expect(orders.createOrder).not.toHaveBeenCalled();
  });

  it('asks instead of guessing an ambiguous or unknown dish', async () => {
    const vague = await run({
      ...sale,
      items: [{ name: 'coff', quantity: 1 }],
    });
    expect(text(vague)).toContain('several dishes');
    const none = await run({
      ...sale,
      items: [{ name: 'pizza', quantity: 1 }],
    });
    expect(text(none)).toContain('No dish');
    expect(orders.createOrder).not.toHaveBeenCalled();
  });
});
