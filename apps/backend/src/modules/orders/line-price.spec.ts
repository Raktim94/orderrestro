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

describe('weighed lines', () => {
  const weightedItem = {
    id: 'w1',
    name: 'Mysore Pak',
    price: 0,
    halfPrice: null,
    taxRatePercent: 0,
    soldByWeight: true,
    weightPricePerKg: 800,
  } as never;
  const build = (cart: Record<string, unknown>) =>
    (svc() as any).buildLine(
      { menuItemId: 'w1', quantity: 1, modifierIds: [], ...cart },
      new Map([['w1', weightedItem]]),
      new Map(),
      'INCLUSIVE',
      false,
    );

  it('prices by weighed grams and snapshots weight + per-kg price', () => {
    const line = build({ weightGrams: 250 });
    expect(line.priced.lineTotal).toBe(200);
    expect(line.menuItem.price).toBe(200);
    expect(line.menuItem.name).toBe('Mysore Pak (250 g)');
    expect(line.weighted).toEqual({
      weightGrams: 250,
      weightPricePerKg: 800,
      grossWeightGrams: null,
      tareWeightGrams: null,
    });
  });

  it('rounds the weighed charge to 2 decimals', () => {
    const item = {
      ...(weightedItem as unknown as Record<string, unknown>),
      weightPricePerKg: 333,
    } as never;
    const line = (svc() as any).buildLine(
      { menuItemId: 'w1', quantity: 1, modifierIds: [], weightGrams: 150 },
      new Map([['w1', item]]),
      new Map(),
      'INCLUSIVE',
      false,
    );
    expect(line.priced.lineTotal).toBe(49.95);
  });

  it('rejects missing weight, quantity != 1, portions, and weight on plain items', () => {
    expect(() => build({})).toThrow(/needs a weight/);
    expect(() => build({ weightGrams: 100, quantity: 2 })).toThrow(
      /one weighed line/,
    );
    expect(() => build({ weightGrams: 100, portion: 'HALF' })).toThrow(
      /no portions/,
    );
    expect(() =>
      (svc() as any).buildLine(
        { menuItemId: 'm1', quantity: 1, modifierIds: [], weightGrams: 100 },
        new Map([['m1', menuItem]]),
        new Map(),
        'INCLUSIVE',
        false,
      ),
    ).toThrow(/not sold by weight/);
  });

  it('derives net from gross minus tare and snapshots all three', () => {
    const line = build({ grossWeightGrams: 1200, tareWeightGrams: 200 });
    expect(line.weighted).toEqual({
      weightGrams: 1000,
      weightPricePerKg: 800,
      grossWeightGrams: 1200,
      tareWeightGrams: 200,
    });
    expect(line.priced.lineTotal).toBe(800);
    // A consistent explicit net is accepted.
    expect(
      build({ grossWeightGrams: 1200, tareWeightGrams: 200, weightGrams: 1000 })
        .weighted.weightGrams,
    ).toBe(1000);
  });

  it('rejects inconsistent gross/tare/net combinations', () => {
    expect(() =>
      build({ grossWeightGrams: 1200, tareWeightGrams: 200, weightGrams: 999 }),
    ).toThrow(/gross minus tare/);
    expect(() =>
      build({ grossWeightGrams: 200, tareWeightGrams: 200 }),
    ).toThrow(/tare must be less/);
    expect(() => build({ tareWeightGrams: 50 })).toThrow(/tare needs a gross/);
    expect(() =>
      (svc() as any).buildLine(
        {
          menuItemId: 'm1',
          quantity: 1,
          modifierIds: [],
          grossWeightGrams: 500,
        },
        new Map([['m1', menuItem]]),
        new Map(),
        'INCLUSIVE',
        false,
      ),
    ).toThrow(/not sold by weight/);
  });
});
