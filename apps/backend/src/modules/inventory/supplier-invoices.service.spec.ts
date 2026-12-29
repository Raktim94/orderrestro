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
