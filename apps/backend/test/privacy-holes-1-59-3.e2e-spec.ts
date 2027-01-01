/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- supertest bodies and the socket client are untyped by design */
// The three privacy holes fixed in 1.59.3, proved against a real migrated + seeded Postgres over HTTP and a real
// Socket.IO connection (not mocks).
//   PRIVACY_E2E=1 WEBHOOKS_ALLOW_PRIVATE=true WEBHOOKS_ALLOW_INSECURE=true DATABASE_URL=... JWT_SECRET=x \
//     npx jest --config ./test/jest-e2e.json --runInBand privacy-holes
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';
import { WebhooksService } from '../src/modules/webhooks/webhooks.service';

// socket.io-client is a dependency of the web app only.
const webRequire = createRequire(
  path.join(__dirname, '../../web/package.json'),
);
const { io } = webRequire('socket.io-client') as {
  io: (url: string, opts: object) => any;
};

const run = process.env.PRIVACY_E2E ? describe : describe.skip;
const BRANCH = 'demo-branch';
const q = `?branchId=${BRANCH}`;
const tag = randomUUID().slice(0, 6);
const DEAD_URL = 'http://127.0.0.1:9/';
const PHONE = '+15550142';
const PHONE_DIGITS = '5550142'; // stored normalised
const ADDRESS = '12 Secret Lane';

run('1.59.3 privacy holes (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let port: number;
  let itemId: string;
  const saved = {
    priv: process.env.WEBHOOKS_ALLOW_PRIVATE,
    insecure: process.env.WEBHOOKS_ALLOW_INSECURE,
  };

  const mkKey = async (scopes: string[], expiresAt?: string) =>
    (
      await owner
        .post('/api/v1/integration-api-keys')
        .send({ name: `k-${tag}-${scopes.join('+')}`, scopes, expiresAt })
        .expect(201)
    ).body as { id: string; token: string };
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const deliveries = (endpointId: string) =>
    prisma.webhookDelivery.findMany({ where: { endpointId } });

  beforeAll(async () => {
    process.env.WEBHOOKS_ALLOW_PRIVATE = 'true';
    process.env.WEBHOOKS_ALLOW_INSECURE = 'true';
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
    await app.listen(0, '127.0.0.1');
    port = ((app.getHttpServer() as unknown as Server).address() as AddressInfo)
      .port;
    prisma = app.get(PrismaService);
    await prisma.integrationApiKey.deleteMany({
      where: { name: { startsWith: 'k-' } },
    });
    await prisma.webhookEndpoint.deleteMany({
      where: { url: { startsWith: DEAD_URL } },
    });
    owner = request.agent(app.getHttpServer());
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    const dishes = (await owner.get(`/api/v1/menu/items${q}`).expect(200))
      .body as { id: string; name: string }[];
    itemId = dishes[0].id;
  });
  afterAll(async () => {
    // Keys (and with them their webhooks) are capped per restaurant, and a webhook left pointing at a dead
    // port keeps retrying into the next suite's delivery batch: leave none behind.
    await prisma.integrationApiKey.deleteMany({
      where: { name: { startsWith: `k-${tag}-` } },
    });
    await prisma.webhookEndpoint.deleteMany({
      where: { url: { startsWith: DEAD_URL } },
    });
    await app.close();
    for (const [k, v] of [
      ['WEBHOOKS_ALLOW_PRIVATE', saved.priv],
      ['WEBHOOKS_ALLOW_INSECURE', saved.insecure],
    ] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  describe('AKAR-227: webhooks made by an API key', () => {
    const url = `${DEAD_URL}h`;

    it('a key with only webhooks:manage cannot subscribe to anything that carries guest data', async () => {
      const key = await mkKey(['webhooks:manage']);
      for (const events of [
        ['reservation.created'],
        ['order.created'],
        ['campaign.message'],
        ['order.created', 'reservation.created', 'campaign.message'],
      ]) {
        await request(app.getHttpServer())
          .post('/api/v1/integrations/webhooks')
          .set(bearer(key.token))
          .send({ url, events })
          .expect(403);
      }
    });

    it('campaign.message is refused even to a key with every read scope', async () => {
      const key = await mkKey([
        'webhooks:manage',
        'orders:read',
        'orders:read_customer',
        'reservations:read',
      ]);
      await request(app.getHttpServer())
        .post('/api/v1/integrations/webhooks')
        .set(bearer(key.token))
        .send({ url, events: ['campaign.message'] })
        .expect(403);
    });

    it('a key gets events only for orders it placed, minus phone and address unless it has orders:read_customer; the admin hook gets everything', async () => {
      const scopes = ['webhooks:manage', 'orders:read', 'orders:write'];
      const plain = await mkKey(scopes);
      const pii = await mkKey([...scopes, 'orders:read_customer']);
      const mk = async (k: { token: string }) =>
        (
          await request(app.getHttpServer())
            .post('/api/v1/integrations/webhooks')
            .set(bearer(k.token))
            .send({ url, events: ['order.created'] })
            .expect(201)
        ).body.id as string;
      const plainHook = await mk(plain);
      const piiHook = await mk(pii);
      const adminHook = (
        await owner
          .post('/api/v1/webhooks')
          .send({ url, events: ['order.created'] })
          .expect(201)
      ).body.id as string;
      const place = (k: { token: string }) =>
        request(app.getHttpServer())
          .post(`/api/v1/integrations/locations/${BRANCH}/orders`)
          .set(bearer(k.token))
          .send({
            type: 'DELIVERY',
            customerName: 'Site Customer',
            customerPhone: PHONE,
            delivery: { address: ADDRESS, pincode: '700001', phone: PHONE },
            items: [{ menuItemId: itemId, quantity: 1 }],
          })
          .expect(201);
      await place(plain);
      await place(pii);
      // An order a staff member took is nobody's but the admin hook's.
      await owner
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'DELIVERY',
          delivery: { address: ADDRESS, pincode: '700001', phone: PHONE },
          items: [{ menuItemId: itemId, quantity: 1, modifierIds: [] }],
        })
        .expect(201);
      for (let i = 0; i < 25 && (await deliveries(adminHook)).length < 3; i++)
        await new Promise((r) => setTimeout(r, 200));

      const bodies = async (id: string) =>
        (await deliveries(id)).map((d) => JSON.stringify(d.payload));
      const plainBodies = await bodies(plainHook);
      expect(plainBodies).toHaveLength(1);
      expect(plainBodies[0]).not.toContain(PHONE_DIGITS);
      expect(plainBodies[0]).not.toContain(ADDRESS);
      const piiBodies = await bodies(piiHook);
      expect(piiBodies).toHaveLength(1);
      expect(piiBodies[0]).toContain(PHONE_DIGITS);
      const adminBodies = await bodies(adminHook);
      expect(adminBodies).toHaveLength(3);
      expect(adminBodies.join()).toContain(ADDRESS);
    });

    it('a booking webhook carries an online booking without the phone, and never a staff booking', async () => {
      const key = await mkKey([
        'webhooks:manage',
        'reservations:read',
        'reservations:write',
      ]);
      const hook = (
        await request(app.getHttpServer())
          .post('/api/v1/integrations/webhooks')
          .set(bearer(key.token))
          .send({ url, events: ['reservation.created'] })
          .expect(201)
      ).body.id as string;
      await owner
        .post(`/api/v1/reservations${q}`)
        .send({
          customerName: 'Walk In Wanda',
          phone: PHONE,
          guestCount: 2,
          reservedAt: new Date(Date.now() + 86_400_000).toISOString(),
        })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/v1/integrations/locations/${BRANCH}/reservations`)
        .set(bearer(key.token))
        .send({
          customerName: 'Online Olga',
          phone: PHONE,
          guestCount: 2,
          reservedAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
        })
        .expect(201);
      for (let i = 0; i < 20 && (await deliveries(hook)).length === 0; i++)
        await new Promise((r) => setTimeout(r, 200));
      await new Promise((r) => setTimeout(r, 500));
      const rows = await deliveries(hook);
      expect(rows).toHaveLength(1);
      const text = JSON.stringify(rows[0].payload);
      expect(text).toContain('Online Olga');
      expect(text).not.toContain(PHONE_DIGITS);
      expect(text).not.toContain('Walk In Wanda');
    });

    it('a key past its end date stops receiving events (the expired key still gets 401 on the API)', async () => {
      const key = await mkKey(['webhooks:manage', 'reservations:read']);
      const hook = (
        await request(app.getHttpServer())
          .post('/api/v1/integrations/webhooks')
          .set(bearer(key.token))
          .send({ url, events: ['reservation.created'] })
          .expect(201)
      ).body.id as string;
      await prisma.integrationApiKey.update({
        where: { id: key.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await request(app.getHttpServer())
        .get('/api/v1/integrations/webhooks')
        .set(bearer(key.token))
        .expect(401);
      const booker = await mkKey(['reservations:write']);
      await request(app.getHttpServer())
        .post(`/api/v1/integrations/locations/${BRANCH}/reservations`)
        .set(bearer(booker.token))
        .send({
          customerName: 'After Expiry',
          phone: PHONE,
          guestCount: 2,
          reservedAt: new Date(Date.now() + 4 * 86_400_000).toISOString(),
        })
        .expect(201);
      await new Promise((r) => setTimeout(r, 1000));
      expect(await deliveries(hook)).toHaveLength(0);
    });
  });

  describe('same class, found while auditing', () => {
    it('a key that books a table gets only the fields it could read back, not the staff row', async () => {
      const key = await mkKey(['reservations:write']);
      const res = await request(app.getHttpServer())
        .post(`/api/v1/integrations/locations/${BRANCH}/reservations`)
        .set(bearer(key.token))
        .send({
          customerName: 'Site Guest',
          phone: '+15550177',
          email: 'guest@example.test',
          guestCount: 2,
          reservedAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
          specialRequests: 'window seat',
        })
        .expect(201);
      expect(Object.keys(res.body as object).sort()).toEqual(
        [
          'createdAt',
          'customerName',
          'durationMinutes',
          'guestCount',
          'id',
          'reservedAt',
          'status',
        ].sort(),
      );
      const text = JSON.stringify(res.body);
      for (const leak of ['5550177', 'guest@example.test', 'window seat'])
        expect(text).not.toContain(leak);
    });

    it('a delivery already queued is cut down, or not sent at all once its key expired', async () => {
      const bodies: string[] = [];
      const receiver = http.createServer((req, res) => {
        let b = '';
        req.on('data', (c) => (b += c));
        req.on('end', () => {
          bodies.push(b);
          res.statusCode = 204;
          res.end();
        });
      });
      await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', r));
      const url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/h`;
      try {
        const key = await mkKey(['webhooks:manage', 'orders:read']);
        const hook = (
          await request(app.getHttpServer())
            .post('/api/v1/integrations/webhooks')
            .set(bearer(key.token))
            .send({ url, events: ['order.created'] })
            .expect(201)
        ).body.id as string;
        const queue = (phone: string) =>
          prisma.webhookDelivery.create({
            data: {
              endpointId: hook,
              event: 'order.created',
              payload: {
                event: 'order.created',
                data: { orderId: 'o1', deliveryPhone: phone },
              },
            },
          });
        const svc = app.get(WebhooksService);

        // Queued by an older version with the phone in it: it goes out without it.
        await svc.attempt((await queue('+15550166')).id);
        expect(bodies).toHaveLength(1);
        expect(bodies[0]).toContain('o1');
        expect(bodies[0]).not.toContain('5550166');

        // Key passes its end date while a delivery is waiting: nothing is sent.
        const late = await queue('+15550155');
        await prisma.integrationApiKey.update({
          where: { id: key.id },
          data: { expiresAt: new Date(Date.now() - 1000) },
        });
        await svc.attempt(late.id);
        expect(bodies).toHaveLength(1);
        const row = await prisma.webhookDelivery.findUniqueOrThrow({
          where: { id: late.id },
        });
        expect(row.status).not.toBe('SUCCESS');
        expect(row.lastError).toContain('can no longer receive');
      } finally {
        await new Promise((r) => receiver.close(r));
      }
    });
  });

  describe('AKAR-228: the reply to a guest QR order', () => {
    it('has no cost price, staff note, staff ids or customer profile, even when staff linked a customer', async () => {
      await prisma.menuItem.update({
        where: { id: itemId },
        data: { costPrice: 3.21 },
      });
      const floor = (
        await owner
          .post(`/api/v1/tables/floors${q}`)
          .send({ name: `Priv ${tag}` })
          .expect(201)
      ).body.id as string;
      const t = (
        await owner
          .post(`/api/v1/tables${q}`)
          .send({ floorId: floor, number: `P-${tag}`, capacity: 2 })
          .expect(201)
      ).body;
      await prisma.table.update({
        where: { id: t.id },
        data: { notes: 'STAFF-ONLY-NOTE' },
      });
      const qr = (
        await owner.post(`/api/v1/tables/${t.id}/qr-token${q}`).expect(201)
      ).body.qrToken as string;
      const code = (
        await owner
          .post(`/api/v1/tables/${t.id}/session${q}`)
          .send({})
          .expect(201)
      ).body.code as string;
      const guest = request.agent(app.getHttpServer());
      const tok = (
        await guest
          .post(`/api/v1/public/menu/${qr}/session`)
          .send({ code })
          .expect(201)
      ).body.token as string;
      const order = () =>
        guest
          .post(`/api/v1/public/menu/${qr}/order`)
          .set('x-table-session', tok)
          .send({
            guestName: 'Asha',
            items: [{ menuItemId: itemId, quantity: 1, modifierIds: [] }],
          })
          .expect(201);

      const first = (await order()).body;
      const customer = await prisma.customer.create({
        data: {
          branchId: BRANCH,
          name: 'Regular Rita',
          phone: '+15550199',
          email: 'rita@example.test',
          notes: 'ALLERGIC-TO-NUTS',
        } as never,
      });
      await prisma.order.update({
        where: { id: first.id },
        data: { customerId: customer.id },
      });
      const second = (await order()).body;

      for (const body of [first, second]) {
        const text = JSON.stringify(body);
        for (const leak of [
          '3.21',
          'costPrice',
          'STAFF-ONLY-NOTE',
          'Regular Rita',
          '+15550199',
          'rita@example.test',
          'ALLERGIC-TO-NUTS',
          'createdById',
        ])
          expect(text).not.toContain(leak);
        expect(body).toMatchObject({
          id: first.id,
          orderNumber: expect.any(String),
          ratingToken: expect.any(String),
        });
        expect(body.items.length).toBeGreaterThan(0);
      }
      // A repeated request (same key) is the other path that used to return the staff view.
      const key = `idem-${tag}-aaaa`;
      const send = () =>
        guest
          .post(`/api/v1/public/menu/${qr}/order`)
          .set('x-table-session', tok)
          .send({
            guestName: 'Asha',
            idempotencyKey: key,
            items: [{ menuItemId: itemId, quantity: 1, modifierIds: [] }],
          })
          .expect(201);
      await send();
      const dup = (await send()).body;
      expect(dup.duplicate).toBe(true);
      expect(JSON.stringify(dup)).not.toContain('costPrice');
      expect(JSON.stringify(dup)).not.toContain('STAFF-ONLY-NOTE');

      await prisma.floor.deleteMany({ where: { id: floor } });
    });
  });

  describe('AKAR-229: live connections of a removed phone', () => {
    const deviceId = `phone-${randomUUID()}`;
    const open = (cookie: string) =>
      new Promise<{ sock: any; connected: boolean }>((resolve) => {
        const sock = io(`http://127.0.0.1:${port}`, {
          query: { branchId: BRANCH },
          extraHeaders: { cookie },
          transports: ['websocket'],
          forceNew: true,
          reconnection: false,
        });
        sock.on('connect', () =>
          setTimeout(() => resolve({ sock, connected: sock.connected }), 300),
        );
        sock.on('disconnect', () => resolve({ sock, connected: false }));
        sock.on('connect_error', () => resolve({ sock, connected: false }));
      });
    const cookieOf = (res: request.Response) =>
      (res.headers['set-cookie'] as unknown as string[])
        .map((c) => c.split(';')[0])
        .join('; ');

    it('cuts the open connection and refuses a new one the moment the owner removes the phone', async () => {
      const roles = (await owner.get('/api/v1/users/roles').expect(200))
        .body as { id: string; name: string }[];
      const email = `waiter-${tag}@demo.local`;
      await owner
        .post('/api/v1/users')
        .send({
          name: `Waiter ${tag}`,
          email,
          password: 'Password123!',
          roleId: roles.find((r) => r.name === 'CASHIER')!.id,
          branchIds: [BRANCH],
        })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!', deviceId })
        .expect(201);
      const cookie = cookieOf(login);
      await request(app.getHttpServer())
        .post('/api/v1/pos-devices/heartbeat')
        .set('Cookie', cookie)
        .set('X-Device-Id', deviceId)
        .send({ deviceId, name: 'Waiter phone' })
        .expect(201);

      const live = await open(cookie);
      expect(live.connected).toBe(true);
      const dropped = new Promise<void>((r) =>
        live.sock.on('disconnect', () => r()),
      );

      const list = (await owner.get('/api/v1/pos-devices').expect(200))
        .body as {
        id: string;
        deviceId: string;
      }[];
      const mine = list.find((d) => d.deviceId === deviceId)!;
      await owner.post(`/api/v1/pos-devices/${mine.id}/revoke`).expect(201);

      await Promise.race([
        dropped,
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error('open socket was not closed')), 5000),
        ),
      ]);
      expect(live.sock.connected).toBe(false);
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Cookie', cookie)
        .expect(401);
      const again = await open(cookie);
      expect(again.connected).toBe(false);
      again.sock.close();
    });

    it('cuts the open connection of an account that is switched off', async () => {
      const roles = (await owner.get('/api/v1/users/roles').expect(200))
        .body as { id: string; name: string }[];
      const email = `off-${tag}@demo.local`;
      const created = await owner
        .post('/api/v1/users')
        .send({
          name: `Off ${tag}`,
          email,
          password: 'Password123!',
          roleId: roles.find((r) => r.name === 'CASHIER')!.id,
          branchIds: [BRANCH],
        })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email, password: 'Password123!' })
        .expect(201);
      const live = await open(cookieOf(login));
      expect(live.connected).toBe(true);
      const dropped = new Promise<void>((r) =>
        live.sock.on('disconnect', () => r()),
      );
      await owner
        .patch(`/api/v1/users/${created.body.id}`)
        .send({ isActive: false })
        .expect(200);
      await Promise.race([
        dropped,
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error('open socket was not closed')), 5000),
        ),
      ]);
      expect(live.sock.connected).toBe(false);
    });
  });
});
