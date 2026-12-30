import { SyncController } from './sync.controller';

describe('sync settings', () => {
  it('only lets an owner enable sync', async () => {
    const sync = { enable: jest.fn(), publicStatus: jest.fn() };
    const controller = new SyncController(sync as never, {} as never);
    await expect(
      controller.enable({} as never, { roleName: 'ADMINISTRATOR' } as never),
    ).rejects.toThrow('Only an owner');
    expect(sync.enable).not.toHaveBeenCalled();
  });
});
