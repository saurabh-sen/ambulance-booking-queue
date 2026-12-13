import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  addAmbulance,
  advance,
  assign,
  bookingBody,
  createBooking,
  drain,
  reset,
  setup,
  teardown,
  type Ctx,
} from './helpers.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await teardown(ctx);
});
beforeEach(async () => {
  await reset(ctx.db);
  await drain(ctx.queue);
});

const ambulanceStatus = async (id: number) =>
  (await ctx.db.query<{ status: string }>('SELECT status FROM ambulances WHERE id = $1', [id])).rows[0]!.status;

describe('POST /bookings', () => {
  it('creates a booking in requested status with history', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: '/bookings', payload: bookingBody() });
    expect(res.statusCode).toBe(201);
    const b = res.json();
    expect(b).toMatchObject({ status: 'requested', priority: 'normal', ambulance: null });
    expect(b.history).toEqual([{ from: null, to: 'requested', at: expect.any(String) }]);
  });

  it.each([
    ['missing fields', {}],
    ['bad phone', bookingBody({ phone: '12345' })],
    ['bad priority', bookingBody({ priority: 'asap' })],
    ['latitude not a number', bookingBody({ pickup: { lat: 'x', lng: 78.4 } })],
    ['pickup outside Hyderabad', bookingBody({ pickup: { lat: 12.97, lng: 77.59 } })],
    ['unknown field', { ...bookingBody(), extra: true }],
  ])('rejects %s with 400', async (_name, payload) => {
    const res = await ctx.app.inject({ method: 'POST', url: '/bookings', payload });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_failed');
    expect(res.json().error.message).toBeTruthy();
  });

  it('rejects malformed JSON with 400', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { 'content-type': 'application/json' },
      payload: '{"patientName":',
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /bookings', () => {
  it('filters by status and priority, paginates, and lists critical first', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const n1 = await createBooking(ctx.app, { priority: 'normal' });
    const c1 = await createBooking(ctx.app, { priority: 'critical' });
    const u1 = await createBooking(ctx.app, { priority: 'urgent' });
    await assign(ctx.app, n1);

    const all = (await ctx.app.inject({ url: '/bookings' })).json();
    expect(all.data.map((b: { id: number }) => b.id)).toEqual([c1, u1, n1]);
    expect(all.pagination).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });

    const requested = (await ctx.app.inject({ url: '/bookings?status=requested' })).json();
    expect(requested.data.map((b: { id: number }) => b.id)).toEqual([c1, u1]);

    const multi = (await ctx.app.inject({ url: '/bookings?priority=critical,normal' })).json();
    expect(multi.pagination.total).toBe(2);

    const page2 = (await ctx.app.inject({ url: '/bookings?pageSize=2&page=2' })).json();
    expect(page2.data.map((b: { id: number }) => b.id)).toEqual([n1]);
    expect(page2.pagination.totalPages).toBe(2);
  });

  it('sort=recent lists the most recently updated first', async () => {
    const a = await createBooking(ctx.app);
    const b = await createBooking(ctx.app);
    await advance(ctx.app, a, 'cancelled');
    const res = (await ctx.app.inject({ url: '/bookings?sort=recent' })).json();
    expect(res.data.map((x: { id: number }) => x.id)).toEqual([a, b]);
  });

  it('rejects bad filters with 400', async () => {
    expect((await ctx.app.inject({ url: '/bookings?status=flying' })).statusCode).toBe(400);
    expect((await ctx.app.inject({ url: '/bookings?pageSize=1000' })).statusCode).toBe(400);
    expect((await ctx.app.inject({ url: '/bookings?sort=random' })).statusCode).toBe(400);
  });
});

describe('GET /bookings/:id', () => {
  it('returns 404 for an unknown booking and 400 for a bad id', async () => {
    expect((await ctx.app.inject({ url: '/bookings/999' })).statusCode).toBe(404);
    expect((await ctx.app.inject({ url: '/bookings/abc' })).statusCode).toBe(400);
  });
});

describe('POST /bookings/:id/assign', () => {
  it('critical: sends the nearest free ALS even when a BLS is closer', async () => {
    await addAmbulance(ctx.db, 'BLS-NEAR', 'BLS', 0.005);
    const als = await addAmbulance(ctx.db, 'ALS-FAR', 'ALS', 0.08);
    const id = await createBooking(ctx.app, { priority: 'critical' });
    const res = await assign(ctx.app, id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'assigned', ambulance: { id: als, type: 'ALS' } });
    expect(res.json().etaMinutes).toBeGreaterThan(0);
    expect(await ambulanceStatus(als)).toBe('busy');
  });

  it('critical: falls back to the nearest BLS when no ALS is free', async () => {
    const bls = await addAmbulance(ctx.db, 'BLS-1', 'BLS', 0.02);
    await addAmbulance(ctx.db, 'BLS-2', 'BLS', 0.05);
    const id = await createBooking(ctx.app, { priority: 'critical' });
    expect((await assign(ctx.app, id)).json().ambulance.id).toBe(bls);
  });

  it('normal: sends the nearest ambulance of any type', async () => {
    const als = await addAmbulance(ctx.db, 'ALS-NEAR', 'ALS', 0.01);
    await addAmbulance(ctx.db, 'BLS-FAR', 'BLS', 0.05);
    const id = await createBooking(ctx.app, { priority: 'normal' });
    expect((await assign(ctx.app, id)).json().ambulance.id).toBe(als);
  });

  it('returns 409 when no ambulance is free', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    await assign(ctx.app, await createBooking(ctx.app));
    const res = await assign(ctx.app, await createBooking(ctx.app));
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('no_ambulance_available');
  });

  it('returns 409 when the booking is already assigned', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    await addAmbulance(ctx.db, 'A2', 'BLS', 0.02);
    const id = await createBooking(ctx.app);
    await assign(ctx.app, id);
    const res = await assign(ctx.app, id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/already assigned/);
  });

  it('returns 404 for an unknown booking', async () => {
    expect((await assign(ctx.app, 12345)).statusCode).toBe(404);
  });

  it('publishes a booking.assigned event', async () => {
    await addAmbulance(ctx.db, 'TS09-X', 'ALS', 0.01);
    const id = await createBooking(ctx.app, { priority: 'critical', phone: '9876543210' });
    await assign(ctx.app, id);
    const events = await drain(ctx.queue);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'booking.assigned',
        bookingId: id,
        phone: '9876543210',
        ambulance: { vehicleNumber: 'TS09-X', type: 'ALS' },
      }),
    ]);
  });
});

describe('PATCH /bookings/:id/status', () => {
  it('walks the full lifecycle, records history, frees the ambulance, publishes completed', async () => {
    const amb = await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const id = await createBooking(ctx.app);
    await assign(ctx.app, id);
    for (const expected of ['en_route', 'at_pickup', 'to_hospital', 'completed']) {
      const res = await advance(ctx.app, id);
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe(expected);
      if (expected !== 'completed') expect(await ambulanceStatus(amb)).toBe('busy');
    }
    expect(await ambulanceStatus(amb)).toBe('available');

    const b = (await ctx.app.inject({ url: `/bookings/${id}` })).json();
    expect(b.history.map((h: { to: string }) => h.to)).toEqual([
      'requested',
      'assigned',
      'en_route',
      'at_pickup',
      'to_hospital',
      'completed',
    ]);
    expect(b.history.every((h: { at: string }) => !Number.isNaN(Date.parse(h.at)))).toBe(true);

    const types = (await drain(ctx.queue)).map((e) => e.type);
    expect(types).toEqual(['booking.assigned', 'booking.completed']);
  });

  it('accepts an explicit next status', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const id = await createBooking(ctx.app);
    await assign(ctx.app, id);
    expect((await advance(ctx.app, id, 'en_route')).json().status).toBe('en_route');
  });

  it('409: requested cannot move to assigned without the assign endpoint', async () => {
    const id = await createBooking(ctx.app);
    const res = await advance(ctx.app, id);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toMatch(/assign/);
  });

  it('409: skipping a step or going backwards', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const id = await createBooking(ctx.app);
    await assign(ctx.app, id);
    expect((await advance(ctx.app, id, 'at_pickup')).statusCode).toBe(409);
    expect((await advance(ctx.app, id, 'completed')).statusCode).toBe(409);
    expect((await advance(ctx.app, id, 'requested')).statusCode).toBe(409);
    expect((await ctx.app.inject({ url: `/bookings/${id}` })).json().status).toBe('assigned');
  });

  it.each(['requested', 'assigned', 'en_route', 'at_pickup'])('can cancel from %s', async (from) => {
    const amb = await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const id = await createBooking(ctx.app);
    if (from !== 'requested') await assign(ctx.app, id);
    const steps = ['assigned', 'en_route', 'at_pickup'].indexOf(from);
    for (let i = 0; i < steps; i++) await advance(ctx.app, id);
    const res = await advance(ctx.app, id, 'cancelled');
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('cancelled');
    expect(await ambulanceStatus(amb)).toBe('available');
  });

  it('409: cannot cancel from to_hospital, and nothing moves after a terminal state', async () => {
    const amb = await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const id = await createBooking(ctx.app);
    await assign(ctx.app, id);
    for (let i = 0; i < 3; i++) await advance(ctx.app, id);
    const res = await advance(ctx.app, id, 'cancelled');
    expect(res.statusCode).toBe(409);
    expect(await ambulanceStatus(amb)).toBe('busy');

    await advance(ctx.app, id); // completed
    expect((await advance(ctx.app, id)).statusCode).toBe(409);
    expect((await advance(ctx.app, id, 'cancelled')).statusCode).toBe(409);

    const cancelledId = await createBooking(ctx.app);
    await advance(ctx.app, cancelledId, 'cancelled');
    expect((await assign(ctx.app, cancelledId)).statusCode).toBe(409);
    expect((await advance(ctx.app, cancelledId)).statusCode).toBe(409);
  });

  it('400 for an unknown status value, 404 for an unknown booking', async () => {
    const id = await createBooking(ctx.app);
    expect((await advance(ctx.app, id, 'teleported')).statusCode).toBe(400);
    expect((await advance(ctx.app, 9999)).statusCode).toBe(404);
  });

  it('a freed ambulance can be assigned again', async () => {
    const amb = await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const first = await createBooking(ctx.app);
    await assign(ctx.app, first);
    await advance(ctx.app, first, 'cancelled');
    const second = await createBooking(ctx.app);
    expect((await assign(ctx.app, second)).json().ambulance.id).toBe(amb);
  });
});

describe('GET /ambulances', () => {
  it('lists ambulances with status and current booking, filterable by status', async () => {
    const a1 = await addAmbulance(ctx.db, 'A1', 'ALS', 0.01);
    await addAmbulance(ctx.db, 'A2', 'BLS', 0.02);
    const id = await createBooking(ctx.app);
    await assign(ctx.app, id);
    const all = (await ctx.app.inject({ url: '/ambulances' })).json().data;
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ id: a1, status: 'busy', activeBookingId: id });
    const free = (await ctx.app.inject({ url: '/ambulances?status=available' })).json().data;
    expect(free.map((a: { vehicleNumber: string }) => a.vehicleNumber)).toEqual(['A2']);
  });
});
