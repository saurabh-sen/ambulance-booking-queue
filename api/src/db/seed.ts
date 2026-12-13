import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { config } from '../config.js';
import { createPool } from './pool.js';

/** Made-up fleet spread around Hyderabad. Vehicle numbers are fictional. */
export const SEED_AMBULANCES = [
  { vehicle: 'TS09-RD-0101', type: 'ALS', lat: 17.4399, lng: 78.4983, area: 'Secunderabad' },
  { vehicle: 'TS09-RD-0102', type: 'BLS', lat: 17.4126, lng: 78.4392, area: 'Banjara Hills' },
  { vehicle: 'TS09-RD-0103', type: 'ALS', lat: 17.4483, lng: 78.3915, area: 'Madhapur' },
  { vehicle: 'TS09-RD-0104', type: 'BLS', lat: 17.4435, lng: 78.3772, area: 'HITEC City' },
  { vehicle: 'TS09-RD-0105', type: 'BLS', lat: 17.4401, lng: 78.3489, area: 'Gachibowli' },
  { vehicle: 'TS09-RD-0106', type: 'ALS', lat: 17.4948, lng: 78.3996, area: 'Kukatpally' },
  { vehicle: 'TS09-RD-0107', type: 'BLS', lat: 17.3616, lng: 78.4747, area: 'Charminar' },
  { vehicle: 'TS09-RD-0108', type: 'BLS', lat: 17.3457, lng: 78.5522, area: 'LB Nagar' },
  { vehicle: 'TS09-RD-0109', type: 'ALS', lat: 17.4062, lng: 78.5591, area: 'Uppal' },
  { vehicle: 'TS09-RD-0110', type: 'BLS', lat: 17.3871, lng: 78.4917, area: 'Abids' },
  { vehicle: 'TS09-RD-0111', type: 'BLS', lat: 17.4569, lng: 78.5383, area: 'Tarnaka' },
  { vehicle: 'TS09-RD-0112', type: 'ALS', lat: 17.3297, lng: 78.4313, area: 'Attapur' },
] as const;

/** Idempotent: re-running does not duplicate or reset existing vehicles. */
export async function seed(pool: pg.Pool): Promise<number> {
  let inserted = 0;
  for (const a of SEED_AMBULANCES) {
    const res = await pool.query(
      `INSERT INTO ambulances (vehicle_number, type, lat, lng)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (vehicle_number) DO NOTHING`,
      [a.vehicle, a.type, a.lat, a.lng],
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const pool = createPool(config.databaseUrl);
  seed(pool)
    .then((n) => console.log(`seeded ${n} ambulances`))
    .finally(() => pool.end());
}
