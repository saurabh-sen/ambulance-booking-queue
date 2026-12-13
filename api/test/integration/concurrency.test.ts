import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addAmbulance, assign, createBooking, reset, setup, teardown, type Ctx } from './helpers.js';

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

async function activeAssignmentsPerAmbulance() {
  return (
    await ctx.db.query<{ ambulance_id: number; n: number }>(
      `SELECT ambulance_id, COUNT(*) AS n FROM bookings
       WHERE ambulance_id IS NOT NULL AND status NOT IN ('completed', 'cancelled')
       GROUP BY ambulance_id`,
    )
  ).rows;
}

describe('concurrent assignment', () => {
  it('one free ambulance, ten dispatchers clicking assign on different bookings at once → exactly one wins', async () => {
    const amb = await addAmbulance(ctx.db, 'ONLY', 'ALS', 0.01);
    const ids = await Promise.all(Array.from({ length: 10 }, () => createBooking(ctx.app, { priority: 'critical' })));

    const results = await Promise.all(ids.map((id) => assign(ctx.app, id)));
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(9);
    expect(await activeAssignmentsPerAmbulance()).toEqual([{ ambulance_id: amb, n: 1 }]);
  });

  it('two dispatchers assigning the same booking at once → assigned once, one ambulance used', async () => {
    await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    await addAmbulance(ctx.db, 'A2', 'BLS', 0.02);
    const id = await createBooking(ctx.app);

    const results = await Promise.all(Array.from({ length: 5 }, () => assign(ctx.app, id)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    const busy = (await ctx.db.query(`SELECT id FROM ambulances WHERE status = 'busy'`)).rowCount;
    expect(busy).toBe(1);
  });

  it('as many free ambulances as bookings → every booking gets a distinct ambulance', async () => {
    for (let i = 0; i < 5; i++) await addAmbulance(ctx.db, `A${i}`, i % 2 ? 'ALS' : 'BLS', 0.01 * (i + 1));
    const ids = await Promise.all(Array.from({ length: 5 }, () => createBooking(ctx.app)));

    const results = await Promise.all(ids.map((id) => assign(ctx.app, id)));
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200, 200, 200]);
    const used = new Set(results.map((r) => r.json().ambulance.id));
    expect(used.size).toBe(5);
    expect((await activeAssignmentsPerAmbulance()).every((r) => r.n === 1)).toBe(true);
  });

  it('the database itself refuses a second active booking for the same ambulance', async () => {
    const amb = await addAmbulance(ctx.db, 'A1', 'BLS', 0.01);
    const b1 = await createBooking(ctx.app);
    const b2 = await createBooking(ctx.app);
    await ctx.db.query(`UPDATE bookings SET status = 'assigned', ambulance_id = $1 WHERE id = $2`, [amb, b1]);
    await expect(
      ctx.db.query(`UPDATE bookings SET status = 'assigned', ambulance_id = $1 WHERE id = $2`, [amb, b2]),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
