import { ForbiddenException } from '@nestjs/common';
import type { SessionUser } from '@nodedr-restaurant/types';
import { editBillSchema, ReportsController } from './reports.controller';

describe('editing a paid bill from reports', () => {
  const editBill = jest.fn().mockResolvedValue({});
  const controller = new ReportsController(
    { editBill } as never,
    { assertAccess: jest.fn() } as never,
  );
  const user = (roleName: string) =>
    ({
      id: 'u',
      restaurantId: 'r',
      roleName,
      permissions: ['reports.access', 'orders.edit', 'data.export'],
    }) as unknown as SessionUser;
  const dto = { reason: 'wrong method' };

  beforeEach(() => editBill.mockClear());

  it.each(['OWNER', 'ADMINISTRATOR'])('allows %s', async (role) => {
    await controller.editBill(user(role), 'o', 'b', dto);
    expect(editBill).toHaveBeenCalled();
  });

  it.each(['RESTAURANT_MANAGER', 'CASHIER', 'ACCOUNTANT'])(
    'refuses %s even with report permissions',
    async (role) => {
      await expect(
        controller.editBill(user(role), 'o', 'b', dto),
      ).rejects.toThrow(ForbiddenException);
      expect(editBill).not.toHaveBeenCalled();
    },
  );

  it('does not accept totals or a missing reason', () => {
    expect(editBillSchema.safeParse({ ...dto, totalAmount: 1 }).success).toBe(
      false,
    );
    expect(editBillSchema.safeParse({ guestName: 'x' }).success).toBe(false);
  });
});
