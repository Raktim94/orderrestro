import { SupplierInvoicesService } from './supplier-invoices.service';

describe('SupplierInvoicesService.listInvoices', () => {
  it('caps the branch-wide list at 500 newest rows', async () => {
    const prisma = {
      supplierInvoice: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const svc = new SupplierInvoicesService(prisma as never);
    await svc.listInvoices('b1');
    expect(prisma.supplierInvoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 500 }),
    );
  });
});

describe('SupplierInvoicesService.getInvoiceParseOptions', () => {
  it('returns the branch country and restaurant currency', async () => {
    const prisma = {
      branch: {
        findUnique: jest.fn().mockResolvedValue({
          country: 'DE',
          restaurant: { currency: 'EUR' },
        }),
      },
    };
    const svc = new SupplierInvoicesService(prisma as never);
    await expect(svc.getInvoiceParseOptions('b1')).resolves.toEqual({
      country: 'DE',
      currency: 'EUR',
    });
    expect(prisma.branch.findUnique).toHaveBeenCalledWith({
      where: { id: 'b1' },
      select: { country: true, restaurant: { select: { currency: true } } },
    });
  });
});

describe('SupplierInvoicesService.recordPayment', () => {
  // The invoice as the request first sees it, and as it really is once the
  // row lock is granted: another payment was committed in between.
  function fixture(paidMeanwhile: number) {
    const stale = {
      id: 'inv',
      branchId: 'b1',
      status: 'UNPAID',
      totalAmount: 10000,
      amountPaid: 0,
      creditedAmount: 0,
    };
    let current = stale;
    const order: string[] = [];
    const tx = {
      $queryRaw: jest.fn((sql: TemplateStringsArray) => {
        if (sql.join('?').includes('FROM supplier_invoices')) {
          order.push('lock');
          current = {
            ...stale,
            amountPaid: paidMeanwhile,
            status: paidMeanwhile >= 10000 ? 'PAID' : 'PARTIALLY_PAID',
          };
        }
        return [];
      }),
      supplierInvoice: {
        findFirst: jest.fn(() => {
          order.push('find');
          return current;
        }),
        findUniqueOrThrow: jest.fn(() => {
          order.push('read');
          return current;
        }),
        update: jest.fn(() => ({})),
      },
      supplierPayment: { create: jest.fn(() => ({ id: 'pay' })) },
    };
    const prisma = {
      $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
    };
    const svc = new SupplierInvoicesService(prisma as never);
    return { svc, tx, order };
  }
  const cash = (amount: number) => ({ amount, paymentMethod: 'CASH' }) as never;

  it('refuses a payment when the invoice was paid in full while it waited for the lock', async () => {
    const { svc, tx, order } = fixture(10000);
    await expect(
      svc.recordPayment('b1', 'inv', 'u1', cash(10000)),
    ).rejects.toThrow('exceeds the remaining balance of 0');
    expect(tx.supplierPayment.create).not.toHaveBeenCalled();
    expect(tx.supplierInvoice.update).not.toHaveBeenCalled();
    expect(order).toEqual(['find', 'lock', 'read']);
  });

  it('adds to what was paid while it waited, and settles the invoice on that total', async () => {
    const { svc, tx } = fixture(6000);
    await svc.recordPayment('b1', 'inv', 'u1', cash(4000));
    expect(tx.supplierInvoice.update).toHaveBeenCalledWith({
      where: { id: 'inv' },
      data: { amountPaid: { increment: 4000 }, status: 'PAID' },
    });
  });
});
