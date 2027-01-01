import { guestOrderView } from './public-menu.service';

describe('guestOrderView', () => {
  it('returns an allowlist: no cost price, table notes, staff ids or customer profile', () => {
    const staffView = {
      id: 'o1',
      orderNumber: 'A-7',
      status: 'OPEN',
      totalAmount: '12.00',
      createdById: 'staff-1',
      customerId: 'c1',
      customer: { name: 'Ann', phone: '+15550100', walletBalance: '40' },
      table: { id: 't1', notes: 'VIP, owes us' },
      payments: [{ id: 'p1' }],
      kots: [{ id: 'k1' }],
      items: [
        {
          id: 'i1',
          nameSnapshot: 'Soup',
          quantity: 1,
          unitPriceSnapshot: '12.00',
          lineTotal: '12.00',
          menuItem: { costPrice: '3.21' },
          modifiers: [
            { nameSnapshot: 'Extra', priceAdjSnapshot: '1.00', id: 'm1' },
          ],
        },
      ],
    };
    const out = guestOrderView(staffView);
    const json = JSON.stringify(out);
    for (const leak of [
      'costPrice',
      '3.21',
      'VIP',
      'staff-1',
      'c1',
      '+15550100',
      'walletBalance',
      'payments',
      'kots',
    ])
      expect(json).not.toContain(leak);
    expect(out).toMatchObject({
      id: 'o1',
      orderNumber: 'A-7',
      totalAmount: '12.00',
    });
    expect(out.items[0]).toMatchObject({ nameSnapshot: 'Soup', quantity: 1 });
    expect(out.items[0].modifiers[0]).toEqual({
      nameSnapshot: 'Extra',
      priceAdjSnapshot: '1.00',
    });
  });
});
