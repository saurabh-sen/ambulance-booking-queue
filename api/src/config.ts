export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://rapid:rapid@localhost:5434/rapiddispatch',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:3001',
  /** Average urban ambulance speed used for the ETA estimate. */
  averageSpeedKmh: Number(process.env.AVERAGE_SPEED_KMH ?? 30),
};
