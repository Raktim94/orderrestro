import { StockJournalService } from './stock-journal.service';

// The journal's `take` comes straight from the query string (`?take=abc`, `?take=-5`).
describe('StockJournalService.list take', () => {
  function build() {
    const findMany = jest.fn<Promise<unknown[]>, [{ take: number }]>();
    findMany.mockResolvedValue([]);
    const svc = new StockJournalService(
      { stockMovement: { findMany } } as never,
      {} as never,
      {} as never,
    );
    return { svc, findMany };
  }

  it.each([
    [undefined, 101],
    [20, 21],
    [9999, 501],
    [Number.NaN, 101],
    [-5, 101],
    [0, 101],
    [2.7, 3],
  ])('take %p asks the database for %p rows', async (take, asked) => {
    const { svc, findMany } = build();
    await svc.list('b1', { take });
    expect(findMany.mock.calls[0][0].take).toBe(asked);
  });
});
