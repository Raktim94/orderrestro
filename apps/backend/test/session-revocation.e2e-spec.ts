/* eslint-disable @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// An admin changing a staff member's password must end that person's existing sessions
// (a stolen cookie must not outlive the password reset). Opt-in:
//   REVOKE_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand session-revocation
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

const run = process.env.REVOKE_E2E ? describe : describe.skip;
const tag = randomUUID().slice(0, 6);

run('Session revocation on password change (e2e)', () => {
  let app: INestApplication<App>;
  let owner: ReturnType<typeof request.agent>;

  const login = async (email: string, password: string, expected = 201) => {
    const a = request.agent(app.getHttpServer());
    await a
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(expected);
    return a;
  };

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ThrottlerStorage)
      .useValue({
        increment: () =>
          Promise.resolve({
            totalHits: 1,
            timeToExpire: 60,
            isBlocked: false,
            timeToBlockExpire: 0,
          }),
      })
      .compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api', { exclude: [] });
    await app.init();
    owner = await login('owner@demo.local', 'Password123!');
  });
  afterAll(async () => {
    await app.close();
  });

  it('kills the old session on a password change, lets the new password in, and spares other users', async () => {
    const roles = (await owner.get('/api/v1/users/roles').expect(200)).body as {
      id: string;
      name: string;
    }[];
    const mk = async (n: string) => {
      const email = `${n}-${tag}@demo.local`;
      const res = await owner
        .post('/api/v1/users')
        .send({
          name: n,
          email,
          password: 'Password123!',
          roleId: roles.find((r) => r.name === 'WAITER')!.id,
          branchIds: ['demo-branch'],
        })
        .expect(201);
      return { email, id: res.body.id as string };
    };
    const victim = await mk('victim');
    const bystander = await mk('bystander');
    const stolen = await login(victim.email, 'Password123!');
    const other = await login(bystander.email, 'Password123!');
    await stolen.get('/api/v1/auth/me').expect(200);
    const apiKey = (
      await stolen
        .post('/api/v1/staff-api-keys')
        .send({ name: 'left behind' })
        .expect(201)
    ).body.token as string;
    const mcp = () =>
      request(app.getHttpServer())
        .post('/api/v1/mcp')
        .set('Authorization', `Bearer ${apiKey}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    await mcp().expect(200);

    await new Promise((r) => setTimeout(r, 20)); // a different millisecond from the login, nothing more
    await owner
      .patch(`/api/v1/users/${victim.id}`)
      .send({ password: 'NewPassw0rd!x' })
      .expect(200);

    await stolen.get('/api/v1/auth/me').expect(401);
    await login(victim.email, 'Password123!', 401);
    await mcp().expect(401);
    const fresh = await login(victim.email, 'NewPassw0rd!x');
    await fresh.get('/api/v1/auth/me').expect(200);
    await other.get('/api/v1/auth/me').expect(200);
  });

  it('never says whose PIN was guessed while creating staff over MCP', async () => {
    const key = (
      await owner
        .post('/api/v1/staff-api-keys')
        .send({ name: `pin-${tag}` })
        .expect(201)
    ).body.token as string;
    const create = (args: Record<string, string>) =>
      request(app.getHttpServer())
        .post('/api/v1/mcp')
        .set('Authorization', `Bearer ${key}`)
        .set('Accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'create_staff_member', arguments: args },
        });
    const pin = String(100000 + Math.floor(Math.random() * 899999));
    const staff = (n: string, extra: Record<string, string>) => ({
      name: n,
      email: `${n}-${tag}@demo.local`,
      role: 'WAITER',
      branchId: 'demo-branch',
      pin,
      ...extra,
    });
    await create(staff('pinholder', {})).expect(200);
    // a request that would fail anyway must not reveal that the PIN is in use
    const short = await create(staff('prober', { password: 'x' }));
    expect(short.text).toContain('at least 8 characters');
    const taken = await create(staff('prober', {}));
    expect(taken.text).toContain('cannot be used');
    expect(taken.text).not.toContain('pinholder');
    expect(taken.text).not.toContain(pin);
  });
});
