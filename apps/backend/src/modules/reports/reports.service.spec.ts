/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- hand-built Prisma/jest mocks */
import { BadRequestException } from '@nestjs/common';
import { ReportsService } from './reports.service';

type ProdLine = {
  role: string;
  ingredientId: string;
  ingredient: { name: string; unit: string };
  expectedQuantity: number | null;
  quantity: number;
};

type OrderItemRow = {
  id: string;
  quantity: number;
  portionRatio: number;
  recipeVersion: number | null;
  menuItem: { stockIngredientId: string | null };
};

function makeReports(prismaOverrides: {
  productionEntries?: unknown[];
  orderItems?: unknown[];
  stockMovements?: unknown[];
  ingredients?: unknown[];
  recipes?: unknown[];
}) {
  type PrismaMock = {
    productionEntry: { findMany: jest.Mock };
    orderItem: { findMany: jest.Mock };
    stockMovement: { findMany: jest.Mock };
    ingredient: { findMany: jest.Mock };
    productRecipe: { findMany: jest.Mock };
  };
  const prisma: PrismaMock = {
    productionEntry: {
      findMany: jest
        .fn()
        .mockResolvedValue(prismaOverrides.productionEntries ?? []),
    },
    orderItem: {
      findMany: jest.fn().mockResolvedValue(prismaOverrides.orderItems ?? []),
    },
    stockMovement: {
      findMany: jest
        .fn()
        .mockResolvedValue(prismaOverrides.stockMovements ?? []),
    },
    ingredient: {
      findMany: jest.fn().mockResolvedValue(prismaOverrides.ingredients ?? []),
    },
    productRecipe: {
      findMany: jest.fn().mockResolvedValue(prismaOverrides.recipes ?? []),
    },
  };
  const time = {
    tzForBranch: jest.fn().mockResolvedValue('Asia/Kolkata'),
  } as never;
  const accounting = {} as never;
  const svc = new ReportsService(prisma as never, time, accounting);
  return { svc, prisma };
}

describe('ReportsService production-variance', () => {
  const tomatoLine: ProdLine = {
    role: 'INPUT',
    ingredientId: 'ing-1',
    ingredient: { name: 'Tomato', unit: 'KG' },
    expectedQuantity: 10,
    quantity: 12,
  };

  it('computes expected vs actual variance per ingredient', async () => {
    const { svc, prisma } = makeReports({
      productionEntries: [
        {
          id: 'e1',
          entryNo: 'BATCH-001',
          status: 'POSTED',
          producedAt: new Date('2026-12-01T10:00:00Z'),
          branchId: 'b1',
          lines: [
            tomatoLine,
            {
              role: 'INPUT',
              ingredientId: 'ing-2',
              ingredient: { name: 'Onion', unit: 'KG' },
              expectedQuantity: 5,
              quantity: 4.5,
            },
            {
              role: 'OUTPUT',
              ingredientId: 'ing-3',
              ingredient: { name: 'Sauce', unit: 'L' },
              quantity: 8,
            },
          ],
        },
        {
          ...tomatoLine,
          id: 'e2',
          lines: [{ ...tomatoLine, expectedQuantity: 8, quantity: 8 }],
        },
      ],
    });
    const result = await svc.run(
      'production-variance',
      'b1',
      '2026-12-01',
      '2026-12-02',
    );
    expect(prisma.productionEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          branchId: 'b1',
          status: 'POSTED',
          producedAt: expect.any(Object),
        },
        include: {
          lines: expect.objectContaining({ where: { role: 'INPUT' } }),
        },
      }),
    );
    const rows = result.rows as unknown[][];
    const tomato = rows.find((r) => r[0] === 'Tomato');
    expect(tomato).toEqual(['Tomato', 'KG', 18, 20, 2, 11.11, 2]);
    const onion = rows.find((r) => r[0] === 'Onion');
    expect(onion).toEqual(['Onion', 'KG', 5, 4.5, -0.5, -10, 1]);
  });

  it('queries only POSTED entries and INPUT lines', async () => {
    const { svc, prisma } = makeReports({
      productionEntries: [
        {
          id: 'e1',
          entryNo: 'BATCH-001',
          status: 'POSTED',
          producedAt: new Date('2026-12-01T10:00:00Z'),
          branchId: 'b1',
          lines: [
            {
              role: 'INPUT',
              ingredientId: 'ing-1',
              ingredient: { name: 'Tomato', unit: 'KG' },
              expectedQuantity: 10,
              quantity: 12,
            },
            {
              role: 'OUTPUT',
              ingredientId: 'ing-2',
              ingredient: { name: 'Sauce', unit: 'L' },
              quantity: 8,
            },
          ],
        },
      ],
    });
    await svc.run('production-variance', 'b1', '2026-12-01', '2026-12-02');
    const call = prisma.productionEntry.findMany.mock.calls[0][0];
    expect(call.where.status).toBe('POSTED');
    expect(call.include.lines.where.role).toBe('INPUT');
    const result = await svc.run(
      'production-variance',
      'b1',
      '2026-12-01',
      '2026-12-02',
    );
    const rows = result.rows as unknown[][];
    const tomato = rows.find((r) => r[0] === 'Tomato');
    expect(tomato).toEqual(['Tomato', 'KG', 10, 12, 2, 20, 1]);
  });

  it('rejects invalid dates', async () => {
    const { svc } = makeReports({});
    await expect(
      svc.run('production-variance', 'b1', 'not-a-date', '2026-12-02'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.run('production-variance', 'b1', '2026-12-02', '2026-12-01'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ReportsService sales-variance', () => {
  const orderItem: OrderItemRow = {
    id: 'oi-1',
    quantity: 2,
    portionRatio: 1,
    recipeVersion: 1,
    menuItem: { stockIngredientId: 'stock-1' },
  };

  const recipe = {
    id: 'rp-1',
    branchId: 'b1',
    outputIngredientId: 'stock-1',
    version: 1,
    isActive: true,
    name: 'Tomato Sauce',
    baseOutputQty: 10,
    lines: [
      {
        ingredientId: 'ing-tomato',
        ingredient: { id: 'ing-tomato', name: 'Tomato', unit: 'KG' },
        quantity: 0.5,
      },
      {
        ingredientId: 'ing-onion',
        ingredient: { id: 'ing-onion', name: 'Onion', unit: 'KG' },
        quantity: 0.2,
      },
    ],
  } as any;

  const ingredients = [
    { id: 'ing-tomato', name: 'Tomato', unit: 'KG' },
    { id: 'ing-onion', name: 'Onion', unit: 'KG' },
  ];

  it('computes theoretical vs actual variance per ingredient', async () => {
    const { svc } = makeReports({
      orderItems: [orderItem],
      stockMovements: [
        { ingredientId: 'ing-tomato', quantity: 1.5, type: 'PRODUCTION_USE' },
        { ingredientId: 'ing-onion', quantity: 0.3, type: 'PRODUCTION_USE' },
      ],
      recipes: [recipe],
      ingredients,
    });
    const result = await svc.run(
      'sales-variance',
      'b1',
      '2026-12-01',
      '2026-12-02',
    );
    const rows = result.rows as unknown[][];
    const tomato = rows.find((r) => r[0] === 'Tomato');
    // 2 qty * 1 ratio * 0.5 per line = 1.0 theoretical; 1.5 actual; variance 0.5
    expect(tomato).toEqual(['Tomato', 'KG', 1, 1.5, 0.5, 50, 1]);
    const onion = rows.find((r) => r[0] === 'Onion');
    // 2 * 1 * 0.2 = 0.4 theoretical; 0.3 actual; variance -0.1
    expect(onion).toEqual(['Onion', 'KG', 0.4, 0.3, -0.1, -25, 1]);
  });

  it('filters to recipe version snapped at sale time', async () => {
    const { svc } = makeReports({
      orderItems: [{ ...orderItem, recipeVersion: 2 }], // version 2 but recipe is version 1
      stockMovements: [],
      recipes: [recipe],
      ingredients,
    });
    const result = await svc.run(
      'sales-variance',
      'b1',
      '2026-12-01',
      '2026-12-02',
    );
    const rows = result.rows as unknown[][];
    expect(rows.length).toBe(0);
  });

  it('ignores non-consumption stock movements', async () => {
    const { svc } = makeReports({
      orderItems: [],
      stockMovements: [
        { ingredientId: 'ing-tomato', quantity: 100, type: 'RECEIPT' },
        { ingredientId: 'ing-tomato', quantity: 100, type: 'ADJUSTMENT' },
      ],
      recipes: [],
      ingredients,
    });
    const result = await svc.run(
      'sales-variance',
      'b1',
      '2026-12-01',
      '2026-12-02',
    );
    const rows = result.rows as unknown[][];
    expect(rows.length).toBe(0);
  });

  it('rejects invalid dates', async () => {
    const { svc } = makeReports({});
    await expect(
      svc.run('sales-variance', 'b1', 'not-a-date', '2026-12-02'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.run('sales-variance', 'b1', '2026-12-02', '2026-12-01'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
#   R e - t r i g g e r   C I  
 