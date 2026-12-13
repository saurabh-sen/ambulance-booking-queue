import type { Db } from '../db/pool.js';
import { BOOKING_STATUSES, type BookingStatus } from '../domain/types.js';

export const REPORT_TIMEZONE = 'Asia/Kolkata';

export interface DailySummary {
  date: string;
  timezone: string;
  totalBookings: number;
  byStatus: Record<BookingStatus, number>;
  /** Mean minutes from requested to at_pickup, over bookings created that day that reached pickup. */
  avgMinutesRequestedToPickup: number | null;
  pickupsMeasured: number;
}

/** Today's date (YYYY-MM-DD) in the city's timezone. */
export function todayInCity(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: REPORT_TIMEZONE }).format(now);
}

export async function dailySummary(db: Db, date: string): Promise<DailySummary> {
  const counts = await db.query<{ status: BookingStatus; n: number }>(
    `SELECT status, COUNT(*) AS n FROM bookings
     WHERE (created_at AT TIME ZONE $2)::date = $1::date
     GROUP BY status`,
    [date, REPORT_TIMEZONE],
  );
  const byStatus = Object.fromEntries(BOOKING_STATUSES.map((s) => [s, 0])) as Record<BookingStatus, number>;
  for (const r of counts.rows) byStatus[r.status] = r.n;

  const timing = await db.query<{ avg_minutes: number | null; n: number }>(
    `SELECT AVG(EXTRACT(EPOCH FROM (p.changed_at - r.changed_at)) / 60)::float8 AS avg_minutes,
            COUNT(*) AS n
     FROM bookings b
     JOIN booking_status_history r ON r.booking_id = b.id AND r.to_status = 'requested'
     JOIN booking_status_history p ON p.booking_id = b.id AND p.to_status = 'at_pickup'
     WHERE (b.created_at AT TIME ZONE $2)::date = $1::date`,
    [date, REPORT_TIMEZONE],
  );
  const t = timing.rows[0]!;
  return {
    date,
    timezone: REPORT_TIMEZONE,
    totalBookings: counts.rows.reduce((sum, r) => sum + r.n, 0),
    byStatus,
    avgMinutesRequestedToPickup: t.avg_minutes === null ? null : Math.round(t.avg_minutes * 10) / 10,
    pickupsMeasured: t.n,
  };
}
