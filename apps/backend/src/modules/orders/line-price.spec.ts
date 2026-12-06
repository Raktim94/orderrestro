/* eslint-disable @typescript-eslint/no-unsafe-return -- hand-built Prisma/jest mocks */
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- hand-built Prisma rows */
import { OrdersService, planKotGroups } from './orders.service';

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

describe('course assignment in buildLine', () => {
  const courses = new Map([
    ['c1', { id: 'c1', name: 'Starters', sortOrder: 0, isActive: true }],
    ['c2', { id: 'c2', name: 'Mains', sortOrder: 1, isActive: true }],
    ['c3', { id: 'c3', name: 'Desserts', sortOrder: 2, isActive: false }],
  ]);
  const build = (cart: Record<string, unknown>, item = menuItem) =>
    (svc() as any).buildLine(
      { menuItemId: 'm1', quantity: 1, modifierIds: [], ...cart },
      new Map([['m1', item]]),
      new Map(),
      'INCLUSIVE',
      false,
      new Map(),
      courses,
    );

  it('uses an explicit active course from the cart', () => {
    expect(build({ courseId: 'c2' }).course).toEqual({
      id: 'c2',
      name: 'Mains',
    });
  });

  it('rejects an unknown or inactive explicit course', () => {
    expect(() => build({ courseId: 'nope' })).toThrow(/Course is invalid/);
    expect(() => build({ courseId: 'c3' })).toThrow(/Course is invalid/);
  });

  it('falls back to the menu item default course, softly when inactive', () => {
    const withDefault = {
      ...(menuItem as unknown as Record<string, unknown>),
      defaultCourseId: 'c1',
    } as never;
    expect(build({}, withDefault).course).toEqual({
      id: 'c1',
      name: 'Starters',
    });
    const staleDefault = {
      ...(menuItem as unknown as Record<string, unknown>),
      defaultCourseId: 'c3',
    } as never;
    expect(build({}, staleDefault).course).toBeNull();
  });

  it('leaves lines course-less by default (original behaviour)', () => {
    expect(build({}).course).toBeNull();
  });
});

describe('planKotGroups', () => {
  const courses = [
    { id: 'c1', name: 'Starters', sortOrder: 0 },
    { id: 'c2', name: 'Mains', sortOrder: 1 },
    { id: 'c3', name: 'Desserts', sortOrder: 2 },
  ];
  const stations = new Map([
    ['m1', 's1'],
    ['m2', 's1'],
    ['m3', 's2'],
  ]);

  it('groups by station + course and holds later courses only', () => {
    const groups = planKotGroups(
      [
        {
          id: 'i1',
          menuItemId: 'm1',
          courseId: 'c1',
          courseNameSnapshot: 'Starters',
        },
        {
          id: 'i2',
          menuItemId: 'm2',
          courseId: 'c2',
          courseNameSnapshot: 'Mains',
        },
        {
          id: 'i3',
          menuItemId: 'm3',
          courseId: 'c2',
          courseNameSnapshot: 'Mains',
        },
        {
          id: 'i4',
          menuItemId: 'm1',
          courseId: null,
          courseNameSnapshot: null,
        },
      ],
      stations,
      courses,
    );
    expect(groups).toHaveLength(4);
    const byCourse = (id: string | null) =>
      groups.find((g) => g.courseId === id && g.stationId === 's1');
    expect(byCourse('c1')?.held).toBe(false);
    expect(byCourse('c2')?.held).toBe(true);
    expect(byCourse(null)?.held).toBe(false);
    expect(groups.find((g) => g.stationId === 's2')?.held).toBe(true);
    expect(byCourse('c2')?.items.map((i) => i.id)).toEqual(['i2']);
  });

  it('falls back to the course list name when the snapshot is missing', () => {
    const groups = planKotGroups(
      [
        {
          id: 'i1',
          menuItemId: 'm1',
          courseId: 'c3',
          courseNameSnapshot: null,
        },
      ],
      stations,
      courses,
    );
    expect(groups[0].courseNameSnapshot).toBe('Desserts');
    // The only course present fires immediately, held or not.
    expect(groups[0].held).toBe(false);
  });
});
