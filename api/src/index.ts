import { buildApp } from './app.js';
import { config } from './config.js';
import { parseCorsOrigins } from './cors.js';
import { migrate } from './db/migrate.js';
import { createPool } from './db/pool.js';
import { seed } from './db/seed.js';
import { LoggingSmsSender, NotificationConsumer } from './events/notifications.js';
import { InMemoryQueue } from './events/queue.js';
import type { BookingEvent } from './events/types.js';

async function main() {
  const db = createPool(config.databaseUrl);
  const queue = new InMemoryQueue<BookingEvent>({ visibilityTimeoutMs: 30_000 });
  const app = buildApp({
    db,
    queue,
    corsOrigin: parseCorsOrigins(config.corsOrigin),
    averageSpeedKmh: config.averageSpeedKmh,
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
  });

  const applied = await migrate(db);
  if (applied.length) app.log.info({ applied }, 'migrations applied');
  if (process.env.SEED !== 'false') {
    const n = await seed(db);
    if (n) app.log.info(`seeded ${n} ambulances`);
  }

  // The consumer is independent of the HTTP layer: it only depends on the
  // queue. With SQS it would run as its own process or Lambda.
  const consumer = new NotificationConsumer(
    queue,
    new LoggingSmsSender(app.log.child({ component: 'notifications' })),
    app.log.child({ component: 'notifications' }),
  );
  consumer.start();

  await app.listen({ port: config.port, host: '0.0.0.0' });

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    await app.close();
    await consumer.stop();
    await db.end();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
