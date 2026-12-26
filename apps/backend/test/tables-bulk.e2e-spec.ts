/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call -- supertest bodies are untyped by design */
//   TABLES_E2E=1 DATABASE_URL=... JWT_SECRET=x npx jest --config ./test/jest-e2e.json --runInBand tables-bulk
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { PrismaService } from './../src/prisma/prisma.service';

const run = process.env.TABLES_E2E ? describe : describe.skip;
const BRANCH = 'demo-branch';
const q = `?branchId=${BRANCH}`;
const tag = randomUUID().slice(0, 5);

run('Floor sections and bulk tables (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let floorId: string;
  let ids: string[];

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
    prisma = app.get(PrismaService);
    owner = request.agent(app.getHttpServer());
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    floorId = (
      await owner
        .post(`/api/v1/tables/floors${q}`)
        .send({ name: `Rooftop ${tag}` })
        .expect(201)
    ).body.id;
    await owner
      .post(`/api/v1/tables/floors${q}`)
      .send({ name: `Garden ${tag}` })
      .expect(201);
  });
  afterAll(async () => {
    await prisma.floor.deleteMany({
      where: { name: { in: [`Rooftop ${tag}`, `Garden ${tag}`] } },
    });
    await app.close();
  });

  it('creates several tables in one go, in a grid, with the chosen size and shape', async () => {
    const res = await owner
      .post(`/api/v1/tables/bulk${q}`)
      .send({
        floorId,
        numbers: ['R1', 'R2', 'R3', 'R4', 'R5', 'R6'],
        capacity: 4,
        shape: 'booth',
        width: 120,
        height: 60,
        columns: 3,
      })
      .expect(201);
    ids = res.body.map((t: { id: string }) => t.id);
    const t = res.body as {
      number: string;
      posX: number;
      posY: number;
      shape: string;
      width: number;
    }[];
    expect(t.every((x) => x.shape === 'booth' && x.width === 120)).toBe(true);
    expect(t[0].posX).toBe(20);
    expect(t[1].posX).toBe(20 + 140);
    expect(t[3].posX).toBe(20); // fourth table starts the second row
    expect(t[3].posY).toBe(20 + 80);
  });

  it('refuses duplicate numbers on the same floor and unknown shapes', async () => {
    expect(
      (
        await owner
          .post(`/api/v1/tables/bulk${q}`)
          .send({ floorId, numbers: ['R1'], capacity: 2 })
      ).status,
    ).toBe(400);
    expect(
      (
        await owner
          .post(`/api/v1/tables/bulk${q}`)
          .send({ floorId, numbers: ['Z1'], shape: 'hexagon' })
      ).status,
    ).toBe(400);
  });

  it('changes seats and shape for a selection in one call', async () => {
    const res = await owner
      .patch(`/api/v1/tables/bulk${q}`)
      .send({ ids: ids.slice(0, 3), capacity: 6, shape: 'counter' })
      .expect(200);
    expect(
      res.body.every(
        (t: { capacity: number; shape: string }) =>
          t.capacity === 6 && t.shape === 'counter',
      ),
    ).toBe(true);
    expect(
      (await owner.patch(`/api/v1/tables/bulk${q}`).send({ ids })).status,
    ).toBe(400);
  });

  it('will not delete a table that has an open order, singly or in a selection', async () => {
    const items = (await owner.get(`/api/v1/menu/items${q}`).expect(200))
      .body as { id: string }[];
    const order = (
      await owner
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'DINE_IN',
          tableId: ids[0],
          items: [{ menuItemId: items[0].id, quantity: 1, modifierIds: [] }],
        })
        .expect(201)
    ).body;
    const single = await owner.delete(`/api/v1/tables/${ids[0]}${q}`);
    expect(single.status).toBe(409);
    expect(single.body.message).toMatch(/open order/);
    const bulk = await owner
      .post(`/api/v1/tables/bulk-delete${q}`)
      .send({ ids });
    expect(bulk.status).toBe(409);
    expect(await prisma.table.count({ where: { id: { in: ids } } })).toBe(6); // all or nothing
    await prisma.order.update({
      where: { id: order.id },
      data: { status: 'CANCELLED' },
    });
    await prisma.table.updateMany({
      where: { id: { in: ids } },
      data: { status: 'AVAILABLE' },
    });
  });

  it('saves lunch and dinner layouts, switches between them, and refuses to hide a busy table', async () => {
    const fresh = (
      await owner
        .post(`/api/v1/tables/bulk${q}`)
        .send({ floorId, numbers: ['L1', 'L2', 'L3'], capacity: 2, columns: 3 })
        .expect(201)
    ).body as { id: string }[];
    const lunch = (
      await owner
        .post(`/api/v1/tables/floors/${floorId}/layouts${q}`)
        .send({ name: 'Lunch' })
        .expect(201)
    ).body;
    expect(
      (
        await owner
          .post(`/api/v1/tables/floors/${floorId}/layouts${q}`)
          .send({ name: 'Lunch' })
      ).status,
    ).toBe(400);
    // dinner = only two of the tables, moved
    await owner
      .patch(`/api/v1/tables/${fresh[2].id}${q}`)
      .send({ posX: 500 })
      .expect(200);
    await prisma.table.update({
      where: { id: fresh[2].id },
      data: { hidden: true },
    });
    const dinner = (
      await owner
        .post(`/api/v1/tables/floors/${floorId}/layouts${q}`)
        .send({ name: 'Dinner' })
        .expect(201)
    ).body;
    await owner
      .post(`/api/v1/tables/layouts/${lunch.id}/activate${q}`)
      .expect(201);
    const list = async (edit = false) =>
      (
        (
          await owner
            .get(`/api/v1/tables/floors${q}${edit ? '&edit=1' : ''}`)
            .expect(200)
        ).body as { id: string; tables: { id: string; number: string }[] }[]
      ).find((f) => f.id === floorId)!;
    expect((await list()).tables.map((t) => t.number)).toEqual(
      expect.arrayContaining(['L1', 'L2', 'L3']),
    );
    await owner
      .post(`/api/v1/tables/layouts/${dinner.id}/activate${q}`)
      .expect(201);
    const service = (await list()).tables.map((t) => t.number);
    expect(service).toEqual(expect.arrayContaining(['L1', 'L2']));
    expect(service).not.toContain('L3'); // hidden from service view
    expect((await list(true)).tables.map((t) => t.number)).toContain('L3'); // still there for the editor
    // lunch brings L3 back; an open order on L3 stops dinner from hiding it
    await owner
      .post(`/api/v1/tables/layouts/${lunch.id}/activate${q}`)
      .expect(201);
    const items = (await owner.get(`/api/v1/menu/items${q}`).expect(200))
      .body as { id: string }[];
    const order = (
      await owner
        .post(`/api/v1/orders${q}`)
        .send({
          type: 'DINE_IN',
          tableId: fresh[2].id,
          items: [{ menuItemId: items[0].id, quantity: 1, modifierIds: [] }],
        })
        .expect(201)
    ).body;
    const blocked = await owner.post(
      `/api/v1/tables/layouts/${dinner.id}/activate${q}`,
    );
    expect(blocked.status).toBe(409);
    expect(
      (await owner.delete(`/api/v1/tables/layouts/${lunch.id}${q}`)).status,
    ).toBe(409); // active
    await prisma.order.update({
      where: { id: order.id },
      data: { status: 'CANCELLED' },
    });
    await prisma.table.updateMany({
      where: { id: { in: fresh.map((t) => t.id) } },
      data: { status: 'AVAILABLE' },
    });
    ids.push(...fresh.map((t) => t.id));
  });

  it('deletes empty tables in bulk once nothing is using them', async () => {
    const res = await owner
      .post(`/api/v1/tables/bulk-delete${q}`)
      .send({ ids })
      .expect(201);
    expect(res.body.deleted).toBe(9);
  });
});

run('Table placement and partial edits (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let owner: ReturnType<typeof request.agent>;
  let floorId: string;
  const name = `Placement ${tag}`;
  type Row = {
    id: string;
    number: string;
    posX: number;
    posY: number;
    width: number;
    height: number;
    capacity: number;
    shape: string;
    status: string;
    statusSince: Date;
  };
  const add = (number: string, extra: object = {}) =>
    owner
      .post(`/api/v1/tables${q}`)
      .send({ floorId, number, posX: 20, posY: 20, ...extra });
  const move = (t: Row, posX: number, posY: number) =>
    owner.patch(`/api/v1/tables/layout${q}`).send([
      {
        id: t.id,
        posX,
        posY,
        width: t.width,
        height: t.height,
        rotation: 0,
      },
    ]);
  const rows = () =>
    prisma.table.findMany({ where: { floorId }, orderBy: { number: 'asc' } });
  const clashes = (all: Row[]) =>
    all.filter((a) =>
      all.some(
        (b) =>
          a.id !== b.id &&
          a.posX < b.posX + b.width &&
          b.posX < a.posX + a.width &&
          a.posY < b.posY + b.height &&
          b.posY < a.posY + a.height,
      ),
    ).length;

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
    prisma = app.get(PrismaService);
    owner = request.agent(app.getHttpServer());
    await owner
      .post('/api/v1/auth/login')
      .send({ email: 'owner@demo.local', password: 'Password123!' })
      .expect(201);
    floorId = (
      await owner.post(`/api/v1/tables/floors${q}`).send({ name }).expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await prisma.floor.deleteMany({ where: { id: floorId } });
    await app.close();
  });

  it('never stacks tables, even when several are added at the same moment', async () => {
    await Promise.all(
      ['1', '2', '3', '4', '5', '6'].map((n) =>
        add(n, {
          width: n < '4' ? 80 : 112,
          height: n < '4' ? 80 : 112,
        }).expect(201),
      ),
    );
    expect(clashes(await rows())).toBe(0);
  });

  it('keeps position, size and seats when only the name or number is edited', async () => {
    const [first] = await rows();
    await move(first, 900, 600).expect(200);
    await prisma.table.update({
      where: { id: first.id },
      data: { capacity: 6, shape: 'booth' },
    });
    await owner
      .patch(`/api/v1/tables/${first.id}${q}`)
      .send({ name: 'Window' })
      .expect(200);
    const after = await prisma.table.findUniqueOrThrow({
      where: { id: first.id },
    });
    expect(after).toMatchObject({
      name: 'Window',
      posX: 900,
      posY: 600,
      capacity: 6,
      shape: 'booth',
    });
  });

  it('keeps a floor’s order and visibility when it is renamed', async () => {
    await prisma.floor.update({
      where: { id: floorId },
      data: { sortOrder: 7, isActive: false },
    });
    await owner
      .patch(`/api/v1/tables/floors/${floorId}${q}`)
      .send({ name: `${name} b` })
      .expect(200);
    expect(
      await prisma.floor.findUniqueOrThrow({ where: { id: floorId } }),
    ).toMatchObject({ sortOrder: 7, isActive: false });
  });

  it('refuses a move onto another table or off the floor', async () => {
    const [a, b] = await rows();
    await move(a, b.posX + 10, b.posY).expect(409);
    await move(a, -5, 20).expect(400);
    const [still] = await rows();
    expect(still.posX).toBe(a.posX);
  });

  it('lets tables stacked by an older version be pulled apart one at a time', async () => {
    const [a, b] = await rows();
    await prisma.table.update({
      where: { id: b.id },
      data: { posX: a.posX, posY: a.posY },
    });
    await move(b, 1200, 900).expect(200);
    expect(clashes(await rows())).toBe(0);
  });

  it('rejects blank numbers and impossible seat counts', async () => {
    await add('   ').expect(400);
    await add('90', { capacity: 1000 }).expect(400);
    await add('1').expect(409);
  });

  it('closes guest ordering for a table taken out of use and keeps the timer on a repeated tap', async () => {
    const [t] = await rows();
    const set = (status: string) =>
      owner
        .patch(`/api/v1/tables/${t.id}/status${q}`)
        .send({ status })
        .expect(200);
    await owner.post(`/api/v1/tables/${t.id}/session${q}`).send({}).expect(201);
    const since = (await set('OUT_OF_SERVICE')).body.statusSince;
    expect((await set('OUT_OF_SERVICE')).body.statusSince).toBe(since);
    expect(
      await prisma.tableSession.count({
        where: { tableId: t.id, status: 'ACTIVE' },
      }),
    ).toBe(0);
    await owner.post(`/api/v1/tables/${t.id}/session${q}`).send({}).expect(400);
  });
});
