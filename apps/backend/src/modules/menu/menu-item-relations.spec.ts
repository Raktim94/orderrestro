import { MenuService } from './menu.service';

describe('menu item relations', () => {
  it('rejects categories and stations from another branch on create and update', async () => {
    const prisma = {
      menuCategory: { findFirst: jest.fn().mockResolvedValue(null) },
      kitchenStation: { findFirst: jest.fn().mockResolvedValue(null) },
      menuItem: {
        findFirst: jest.fn().mockResolvedValue({ id: 'item' }),
        create: jest.fn(),
      },
    };
    const service = new MenuService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await expect(
      service.createItem('b1', {
        categoryId: 'foreign',
        modifierGroupIds: [],
      } as never),
    ).rejects.toThrow('Category not found');
    await expect(
      service.updateItem('b1', 'item', 'user', { stationId: 'foreign' }),
    ).rejects.toThrow('Station not found');
    expect(prisma.menuCategory.findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign', branchId: 'b1' },
      select: { id: true },
    });
    expect(prisma.kitchenStation.findFirst).toHaveBeenCalledWith({
      where: { id: 'foreign', branchId: 'b1' },
      select: { id: true },
    });
  });
});
