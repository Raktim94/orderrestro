import {
  canTransitionKot,
  KOT_HOLD_STATUS,
  KOT_NEXT_STATUS,
  KOT_STARTED_STATUSES,
  KOT_TERMINAL_STATUSES,
  KOT_TRANSITIONS,
  kitchenClockStart,
  kitchenProgress,
  kotItemStatusUpdateSchema,
  type KotStatusDto,
} from '@nodedr-restaurant/types';

const ALL: KotStatusDto[] = [
  'NEW',
  'HELD',
  'ACCEPTED',
  'PREPARING',
  'READY',
  'SERVED',
  'CANCELLED',
  'REJECTED',
];

describe('kitchen ticket state machine', () => {
  it('walks the normal path one step at a time', () => {
    const path: KotStatusDto[] = ['NEW'];
    for (
      let next: KotStatusDto | undefined = KOT_NEXT_STATUS.NEW;
      next;
      next = KOT_NEXT_STATUS[next]
    ) {
      expect(canTransitionKot(path[path.length - 1], next)).toBe(true);
      path.push(next);
    }
    expect(path).toEqual(['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED']);
  });

  it('the default advance flow never routes through HELD', () => {
    // Course pacing must not change behaviour for restaurants that do not
    // use it: a NEW ticket still advances straight to ACCEPTED.
    expect(KOT_NEXT_STATUS.NEW).toBe('ACCEPTED');
    expect(KOT_NEXT_STATUS.HELD).toBe('ACCEPTED');
    expect(canTransitionKot('NEW', 'ACCEPTED')).toBe(true);
    // Holding is a separate, explicit action, not the default step.
    expect(KOT_HOLD_STATUS.NEW).toBe('HELD');
    expect(KOT_HOLD_STATUS.ACCEPTED).toBeUndefined();
    expect(KOT_HOLD_STATUS.PREPARING).toBeUndefined();
    expect(canTransitionKot('NEW', 'HELD')).toBe(true);
    expect(canTransitionKot('HELD', 'ACCEPTED')).toBe(true);
  });

  it('never skips a step or goes backwards', () => {
    expect(canTransitionKot('NEW', 'PREPARING')).toBe(false);
    expect(canTransitionKot('NEW', 'READY')).toBe(false);
    expect(canTransitionKot('ACCEPTED', 'READY')).toBe(false);
    expect(canTransitionKot('PREPARING', 'ACCEPTED')).toBe(false);
    expect(canTransitionKot('READY', 'PREPARING')).toBe(false);
  });

  it('has no way out of a terminal state', () => {
    for (const from of KOT_TERMINAL_STATUSES) {
      expect(KOT_TRANSITIONS[from]).toHaveLength(0);
      for (const to of ALL) expect(canTransitionKot(from, to)).toBe(false);
    }
  });

  it('allows the kitchen to decline only food it has not served', () => {
    expect(canTransitionKot('NEW', 'REJECTED')).toBe(true);
    expect(canTransitionKot('ACCEPTED', 'REJECTED')).toBe(true);
    expect(canTransitionKot('PREPARING', 'REJECTED')).toBe(true);
    expect(canTransitionKot('READY', 'REJECTED')).toBe(false);
    expect(canTransitionKot('SERVED', 'REJECTED')).toBe(false);
  });

  it('flags the states where cooking has begun', () => {
    expect(KOT_STARTED_STATUSES).toEqual(['PREPARING', 'READY', 'SERVED']);
  });

  it('every transition target is a known status', () => {
    for (const from of ALL)
      for (const to of KOT_TRANSITIONS[from]) expect(ALL).toContain(to);
  });
});

describe('ticket status request', () => {
  const accepts = (status: string) =>
    kotItemStatusUpdateSchema.safeParse({ status }).success;
  it('accepts every move the kitchen screen offers', () => {
    const offered = [
      ...Object.values(KOT_NEXT_STATUS),
      ...Object.values(KOT_HOLD_STATUS),
    ];
    expect(offered.filter((status) => !accepts(status))).toEqual([]);
  });
  it('still refuses declining or withdrawing a ticket this way', () => {
    expect(['REJECTED', 'CANCELLED', 'NEW'].filter(accepts)).toEqual([]);
  });
});

describe('kitchenProgress', () => {
  it('is the least advanced live ticket', () => {
    expect(kitchenProgress(['READY', 'PREPARING'])).toBe('PREPARING');
    expect(kitchenProgress(['SERVED', 'NEW'])).toBe('NEW');
    expect(kitchenProgress(['SERVED', 'SERVED'])).toBe('SERVED');
  });
  it('ignores withdrawn tickets and is null when none are left', () => {
    expect(kitchenProgress(['CANCELLED', 'REJECTED', 'READY'])).toBe('READY');
    expect(kitchenProgress(['CANCELLED', 'REJECTED'])).toBeNull();
    expect(kitchenProgress([])).toBeNull();
  });
});

describe('kitchenClockStart', () => {
  const createdAt = '2026-12-23T19:00:00.000Z';
  const heldAt = '2026-12-23T19:05:00.000Z';
  const acceptedAt = '2026-12-23T19:40:00.000Z';
  it('is the creation time for a ticket that was never held', () => {
    expect(kitchenClockStart({ createdAt, heldAt: null, acceptedAt })).toBe(
      createdAt,
    );
  });
  it('is the firing time for a held ticket, or the hold time until then', () => {
    expect(kitchenClockStart({ createdAt, heldAt, acceptedAt })).toBe(
      acceptedAt,
    );
    expect(kitchenClockStart({ createdAt, heldAt, acceptedAt: null })).toBe(
      heldAt,
    );
  });
});
