/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access -- supertest bodies are untyped by design */
// Bottles and pour sizes against a REAL, migrated + seeded Postgres.
//   INVENTORY_E2E=1 DATABASE_URL=... JWT_SECRET=x npm run test:e2e -- bar-drinks
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

const run = process.env.INVENTORY_E2E ? describe : describe.skip;
const q = '?branchId=demo-branch';
const tag = randomUUID().slice(0, 6);

run('Drinks sold by pour size (e2e)', () => {
  let app: INestApplication<App>;
  let owner: ReturnType<typeof request.agent>;
  let categoryId: string;
  let drink: {
    id: string;
    price: string;
    stockIngredientId: string;
    servings: { id: string; name: string }[];
  };
  const size = (name: string) =>
    drink.servings.find((s) => s.name === name)!.id;
  const stock = async () =>
    Number(
      (
        await owner
          .get(`/api/v1/inventory/ingredients/${drink.stockIngredientId}${q}`)
          .expect(200)
      ).body.currentStock,
    );
  const order = async (items: { servingId?: string; quantity: number }[]) =>
    (
      await owner
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'TAKEAWAY',
          items: items.map((i) => ({
            ...i,
            menuItemId: drink.id,
            modifierIds: [],
          })),
        })
        .expect(201)
    ).body as {
      id: string;
      totalAmount: string;
      items: { id: string; nameSnapshot: string }[];
    };
  const pay = (o: { id: string; totalAmount: string }) =>
    owner
      .post(`/api/v1/orders/${o.id}/checkout${q}`)
      .send({
        payments: [{ method: 'CASH', amount: Number(o.totalAmount) }],
      })
      .expect(201);

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = mod.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api');
    await app.init();
    owner = request.agent(app.getHttpServer());
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    categoryId = (
      await owner
        .post(`/api/v1/menu/categories${q}`)
        .send({ name: `Bar-${tag}` })
        .expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await app?.close();
  });

  it('creates stock, sizes and the link in one step', async () => {
    drink = (
      await owner
        .post(`/api/v1/menu/drinks${q}`)
        .send({
          name: `Whisky-${tag}`,
          categoryId,
          bottleSize: 750,
          openingBottles: 10,
          servings: [
            { name: '30 ml', quantity: 30, price: 4 },
            { name: '60 ml', quantity: 60, price: 7 },
            { name: 'Bottle', quantity: 750, price: 80 },
          ],
        })
        .expect(201)
    ).body;
    expect(Number(drink.price)).toBe(4);
    expect(await stock()).toBe(7500);
  });

  it('takes each size from stock, priced by the server', async () => {
    const o = await order([{ servingId: size('30 ml'), quantity: 1 }]);
    expect(o.items[0].nameSnapshot).toBe(`Whisky-${tag} (30 ml)`);
    expect(Number(o.totalAmount)).toBe(4);
    await pay(o);
    expect(await stock()).toBe(7470); // 9 full bottles + 720 ml

    await pay(
      await order([
        { servingId: size('60 ml'), quantity: 2 },
        { servingId: size('Bottle'), quantity: 1 },
      ]),
    );
    expect(await stock()).toBe(7470 - 120 - 750);
  });

  it('pours the last drop of a bottle', async () => {
    const before = await stock(); // 6600 = 8 bottles + 600 ml
    await pay(await order([{ servingId: size('60 ml'), quantity: 10 }]));
    expect(await stock()).toBe(before - 600); // exactly 8 bottles
  });

  it('sells the first size when no size is sent', async () => {
    const before = await stock();
    await pay(await order([{ quantity: 1 }]));
    expect(await stock()).toBe(before - 30);
  });

  it('rejects a size from nowhere', async () => {
    await owner
      .post(`/api/v1/orders${q}`)
      .send({
        type: 'TAKEAWAY',
        items: [
          {
            menuItemId: drink.id,
            quantity: 1,
            modifierIds: [],
            servingId: 'nope',
          },
        ],
      })
      .expect(400);
  });

  it('keeps the size on both bills after a split, and refunds return it', async () => {
    const before = await stock();
    const o = await order([{ servingId: size('60 ml'), quantity: 2 }]);
    const split = await owner.post(`/api/v1/orders/${o.id}/split${q}`).send({
      lines: [{ orderItemId: o.items[0].id, quantity: 1 }],
      requestId: randomUUID(),
    });
    expect(split.status).toBe(201);
    const parts: { id: string; totalAmount: string }[] = [];
    for (const id of [o.id, split.body.id as string])
      parts.push(
        (await owner.get(`/api/v1/orders/${id}${q}`).expect(200)).body as {
          id: string;
          totalAmount: string;
        },
      );
    for (const p of parts) await pay(p);
    expect(await stock()).toBe(before - 120);

    const paid = (await owner.get(`/api/v1/orders/${o.id}${q}`).expect(200))
      .body;
    await owner
      .post(`/api/v1/orders/${o.id}/refund${q}`)
      .send({
        amount: Number(paid.totalAmount),
        reason: 'e2e',
        method: 'CASH',
        returnedItems: [{ orderItemId: paid.items[0].id, quantity: 1 }],
      })
      .expect(201);
    expect(await stock()).toBe(before - 60);
  });

  it('links stock while creating a plain item', async () => {
    const item = (
      await owner
        .post(`/api/v1/menu/items${q}`)
        .send({
          categoryId,
          name: `Neat-${tag}`,
          price: 5,
          stock: { ingredientId: drink.stockIngredientId, quantity: 45 },
        })
        .expect(201)
    ).body;
    expect(item.inventoryTracking).toBe('DIRECT');
    expect(Number(item.stockQuantityPerSale)).toBe(45);
  });
});
