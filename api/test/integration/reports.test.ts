import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { todayInCity } from '../../src/services/reports.js';
import { addAmbulance, advance, assign, createBooking, reset, setup, teardown, type Ctx } from './helpers.js';

let ctx: Ctx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await teardown(ctx);
});
beforeEach(async () => {
  await reset(ctx.db);
});

describe('GET /reports/daily-summary', () => {
  it('counts bookings per status and averages requested → at_pickup', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    await addAmbulance(ctx.db, 'A2', 'BLS', 0.02);
    const picked = await createBooking(ctx.app);
    await assign(ctx.app, picked);
    await advance(ctx.app, picked); // en_route
    await advance(ctx.app, picked); // at_pickup
    // Make the timing deterministic: requested 12 minutes before at_pickup.
    await ctx.db.query(
      `UPDATE booking_status_history SET changed_at = changed_at - interval '12 minutes'
       WHERE booking_id = $1 AND to_status = 'requested'`,
      [picked],
    );
    await createBooking(ctx.app); // stays requested
    const cancelled = await createBooking(ctx.app);
    await advance(ctx.app, cancelled, 'cancelled');

    const res = await ctx.app.inject({ url: '/reports/daily-summary' });
    expect(res.statusCode).toBe(200);
    const s = res.json();
    expect(s.date).toBe(todayInCity());
    expect(s.totalBookings).toBe(3);
    expect(s.byStatus).toMatchObject({ requested: 1, at_pickup: 1, cancelled: 1, completed: 0 });
    expect(s.pickupsMeasured).toBe(1);
    expect(s.avgMinutesRequestedToPickup).toBeCloseTo(12, 0);
  });

  it('returns zeros and null average for a day with no bookings', async () => {
    const s = (await ctx.app.inject({ url: '/reports/daily-summary?date=2020-01-01' })).json();
    expect(s.totalBookings).toBe(0);
    expect(s.avgMinutesRequestedToPickup).toBeNull();
  });

  it('rejects a malformed date with 400', async () => {
    expect((await ctx.app.inject({ url: '/reports/daily-summary?date=yesterday' })).statusCode).toBe(400);
  });
});
