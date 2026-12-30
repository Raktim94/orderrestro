import { demoRestricted, routedPath } from './demo.module';

describe('demo restrictions', () => {
  it('blocks API-key and MCP issuance for demo visitors', () => {
    expect(demoRestricted('/v1/staff-api-keys', 'POST')).toBe(true);
    expect(demoRestricted('/v1/integration-api-keys', 'POST')).toBe(true);
    expect(demoRestricted('/v1/mcp', 'POST')).toBe(true);
  });

  it('still allows ordinary reads and checkout', () => {
    expect(demoRestricted('/v1/menu', 'GET')).toBe(false);
    expect(demoRestricted('/v1/orders', 'POST')).toBe(false);
    expect(demoRestricted('/v1/mcp', 'GET')).toBe(false);
  });

  it('never serves a database dump to a demo visitor', () => {
    expect(demoRestricted('/v1/backups/export', 'GET')).toBe(true);
    expect(demoRestricted('/v1/backups/abc123/download', 'GET')).toBe(true);
    expect(demoRestricted('/v1/backups/export', 'POST')).toBe(true);
  });

  it('blocks the self-update apply route for every method', () => {
    expect(demoRestricted('/v1/system/update/apply', 'POST')).toBe(true);
    expect(demoRestricted('/v1/system/update/apply', 'GET')).toBe(true);
    expect(demoRestricted('/v1/system/update/progress', 'GET')).toBe(false);
  });

  it.each([
    '/api/v1/users',
    '/api/v1/Users/',
    '/API/V1/USERS?branchId=x',
    'http://demo.example/api/v1/users',
  ])('matches %s the way the router does', (url) => {
    expect(demoRestricted(routedPath(url), 'POST')).toBe(true);
  });

  it.each([
    '/v1/ai/execute-action',
    '/v1/report-schedules',
    '/v1/report-schedules/abc/send',
    '/v1/integration-hub/abc/enable',
    '/v1/verifactu/certificate',
    '/v1/mydata/send',
    '/v1/marketing/campaigns/abc/send',
    '/v1/reservations/reminders/send',
    '/v1/operations/documents/abc/files',
  ])('blocks writes to %s', (path) => {
    expect(demoRestricted(path, 'POST')).toBe(true);
  });

  it('keeps the rest of those areas usable', () => {
    expect(demoRestricted('/v1/ai/chat', 'POST')).toBe(false);
    expect(demoRestricted('/v1/marketing/coupons', 'POST')).toBe(false);
    expect(demoRestricted('/v1/reservations', 'POST')).toBe(false);
  });
});
