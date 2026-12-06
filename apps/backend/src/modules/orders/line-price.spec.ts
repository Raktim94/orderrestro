/* eslint-disable @typescript-eslint/no-unsafe-return -- hand-built Prisma/jest mocks */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- hand-built Prisma rows */
import { OrdersService } from './orders.service';

const svc = () =>
  new OrdersService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

const menuItem = {
  id: 'm1',
  name: 'Pizza',
  price: 100,
  halfPrice: null,
  taxRatePercent: 10,
} as never;
const modifier = {
  id: 'x1',
  name: 'Extra cheese',
  priceAdjustment: 20,
} as never;

const lineFor = (taxMode: 'INCLUSIVE' | 'EXCLUSIVE') =>
  (svc() as any).buildLine(
    { menuItemId: 'm1', quantity: 1, modifierIds: ['x1'] },
    new Map([['m1', menuItem]]),
    new Map([['x1', modifier]]),
    taxMode,
    false,
  );

describe('unitPriceSnapshot', () => {
  it('reconciles qty x rate to the line total in INCLUSIVE mode', () => {
    const line = lineFor('INCLUSIVE');
    expect(line.priced.lineTotal).toBe(120);
    expect(line.menuItem.price).toBe(120); // was 100
    expect(line.menuItem.price * 1).toBe(line.priced.lineTotal);
  });

  it('reconciles qty x rate to the line total in EXCLUSIVE mode', () => {
    const line = lineFor('EXCLUSIVE');
    expect(line.priced.lineTotal).toBe(132);
    expect(line.menuItem.price).toBe(132); // was 112
    expect(line.menuItem.price * 1).toBe(line.priced.lineTotal);
  });
});

describe('per-diner seat/allergy passthrough', () => {
  const build = (cart: Record<string, unknown>) =>
    (svc() as any).buildLine(
      { menuItemId: 'm1', quantity: 1, modifierIds: [], ...cart },
      new Map([['m1', menuItem]]),
      new Map(),
      'INCLUSIVE',
      false,
    );

  it('carries seat + allergy note through, trimming whitespace-only notes to null', () => {
    expect(
      build({ seatNumber: 2, allergyNote: '  nut allergy  ' }).seat,
    ).toEqual({
      seatNumber: 2,
      allergyNote: 'nut allergy',
    });
    expect(build({ seatNumber: 3 }).seat).toEqual({
      seatNumber: 3,
      allergyNote: null,
    });
    expect(build({ allergyNote: '   ' }).seat).toEqual({
      seatNumber: null,
      allergyNote: null,
    });
    expect(build({}).seat).toEqual({ seatNumber: null, allergyNote: null });
  });
});
