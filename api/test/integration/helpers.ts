import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { migrate } from '../../src/db/migrate.js';
import { createPool, type Db } from '../../src/db/pool.js';
import { InMemoryQueue } from '../../src/events/queue.js';
import type { BookingEvent } from '../../src/events/types.js';

export const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://rapid:rapid@localhost:5434/rapiddispatch_test';

export interface Ctx {
  db: Db;
  app: FastifyInstance;
  queue: InMemoryQueue<BookingEvent>;
}

export async function setup(): Promise<Ctx> {
  const db = createPool(TEST_DB_URL);
  await migrate(db);
  const queue = new InMemoryQueue<BookingEvent>();
  const app = buildApp({ db, queue, corsOrigin: '*', averageSpeedKmh: 30 });
  await app.ready();
  return { db, app, queue };
}

export async function teardown(ctx: Ctx): Promise<void> {
  await ctx.app.close();
  await ctx.db.end();
}

export async function reset(db: Db): Promise<void> {
  await db.query('TRUNCATE booking_status_history, bookings, ambulances RESTART IDENTITY CASCADE');
}

export const CENTRE = { lat: 17.385, lng: 78.4867 };

/** Inserts an ambulance `dLat` degrees north of the city centre (~111 km per degree). */
export async function addAmbulance(db: Db, vehicle: string, type: 'ALS' | 'BLS', dLat: number): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    'INSERT INTO ambulances (vehicle_number, type, lat, lng) VALUES ($1, $2, $3, $4) RETURNING id',
    [vehicle, type, CENTRE.lat + dLat, CENTRE.lng],
  );
  return rows[0]!.id;
}

export function bookingBody(over: Record<string, unknown> = {}) {
  return {
    patientName: 'Test Patient',
    phone: '9000000001',
    pickup: CENTRE,
    destinationHospital: 'Test General Hospital',
    priority: 'normal',
    ...over,
  };
}

export async function createBooking(app: FastifyInstance, over: Record<string, unknown> = {}): Promise<number> {
  const res = await app.inject({ method: 'POST', url: '/bookings', payload: bookingBody(over) });
  if (res.statusCode !== 201) throw new Error(`create failed: ${res.body}`);
  return res.json<{ id: number }>().id;
}

export const assign = (app: FastifyInstance, id: number) =>
  app.inject({ method: 'POST', url: `/bookings/${id}/assign` });

export const advance = (app: FastifyInstance, id: number, status?: string) =>
  app.inject({
    method: 'PATCH',
    url: `/bookings/${id}/status`,
    payload: status === undefined ? {} : { status },
  });

export async function drain(queue: InMemoryQueue<BookingEvent>): Promise<BookingEvent[]> {
  const out: BookingEvent[] = [];
  for (;;) {
    const batch = await queue.receive({ maxMessages: 10 });
    if (batch.length === 0) return out;
    for (const m of batch) {
      out.push(m.body);
      await queue.delete(m.receiptHandle);
    }
  }
}
