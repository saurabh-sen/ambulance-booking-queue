import cors from '@fastify/cors';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import type { Db } from './db/pool.js';
import { AppError } from './errors.js';
import type { MessageQueue } from './events/queue.js';
import type { BookingEvent } from './events/types.js';
import {
  createBookingSchema,
  dailySummaryQuery,
  idParams,
  listAmbulancesQuery,
  listBookingsQuery,
  statusBody,
} from './http/schemas.js';
import { listAmbulances } from './services/ambulances.js';
import { BookingService } from './services/bookings.js';
import { dailySummary, todayInCity } from './services/reports.js';

export interface AppDeps {
  db: Db;
  queue: MessageQueue<BookingEvent>;
  corsOrigin: string | boolean | Array<string | RegExp>;
  averageSpeedKmh: number;
  logger?: FastifyServerOptions['logger'];
}

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  const bookings = new BookingService({
    db: deps.db,
    queue: deps.queue,
    log: app.log,
    averageSpeedKmh: deps.averageSpeedKmh,
  });

  void app.register(cors, { origin: deps.corsOrigin, methods: ['GET', 'POST', 'PATCH'] });

  // Allow PATCH/POST with an empty body even when Content-Type is JSON.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new AppError(400, 'invalid_json', 'Request body is not valid JSON.'), undefined);
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: {
          code: 'validation_failed',
          message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '),
          details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      });
    }
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }
    // Last-resort backstop: the partial unique index caught a double assignment.
    if ((err as { code?: string }).code === '23505') {
      return reply.status(409).send({
        error: { code: 'ambulance_taken', message: 'That ambulance is already on another booking. Try again.' },
      });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send({
        error: { code: 'bad_request', message: err instanceof Error ? err.message : 'Bad request.' },
      });
    }
    req.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong.' } });
  });

  app.get('/health', { logLevel: 'warn' }, async () => {
    await deps.db.query('SELECT 1');
    return { ok: true };
  });

  app.post('/bookings', async (req, reply) => {
    const input = createBookingSchema.parse(req.body ?? {});
    return reply.status(201).send(await bookings.create(input));
  });

  app.get('/bookings', async (req) => bookings.list(listBookingsQuery.parse(req.query)));

  app.get('/bookings/:id', async (req) => bookings.get(idParams.parse(req.params).id));

  app.post('/bookings/:id/assign', async (req) => bookings.assign(idParams.parse(req.params).id));

  app.patch('/bookings/:id/status', async (req) => {
    const { id } = idParams.parse(req.params);
    const { status } = statusBody.parse(req.body);
    return bookings.transition(id, status);
  });

  app.get('/ambulances', async (req) => {
    const { status } = listAmbulancesQuery.parse(req.query);
    return { data: await listAmbulances(deps.db, status) };
  });

  app.get('/reports/daily-summary', async (req) => {
    const { date } = dailySummaryQuery.parse(req.query);
    return dailySummary(deps.db, date ?? todayInCity());
  });

  return app;
}
