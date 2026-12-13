import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { estimateEtaMinutes, pickAmbulance } from '../domain/assignment.js';
import { checkTransition, releasesAmbulance } from '../domain/status.js';
import type {
  AmbulanceType,
  Booking,
  BookingStatus,
  BookingWithHistory,
  Priority,
  StatusChange,
} from '../domain/types.js';
import { conflict, notFound } from '../errors.js';
import type { MessageQueue } from '../events/queue.js';
import type { BookingEvent } from '../events/types.js';
import type { Logger } from '../events/notifications.js';
import { withTransaction, type Db } from '../db/pool.js';
import type { CreateBookingInput } from '../http/schemas.js';

interface BookingRow {
  id: number;
  patient_name: string;
  phone: string;
  pickup_lat: number;
  pickup_lng: number;
  destination_hospital: string;
  priority: Priority;
  status: BookingStatus;
  ambulance_id: number | null;
  vehicle_number: string | null;
  ambulance_type: AmbulanceType | null;
  distance_km: number | null;
  eta_minutes: number | null;
  created_at: Date;
  updated_at: Date;
}

const SELECT_BOOKING = `
  SELECT b.*, a.vehicle_number, a.type AS ambulance_type
  FROM bookings b LEFT JOIN ambulances a ON a.id = b.ambulance_id`;

const PRIORITY_RANK = `CASE b.priority WHEN 'critical' THEN 0 WHEN 'urgent' THEN 1 ELSE 2 END`;

function toBooking(r: BookingRow): Booking {
  return {
    id: r.id,
    patientName: r.patient_name,
    phone: r.phone,
    pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
    destinationHospital: r.destination_hospital,
    priority: r.priority,
    status: r.status,
    ambulanceId: r.ambulance_id,
    ambulance:
      r.ambulance_id !== null && r.vehicle_number !== null && r.ambulance_type !== null
        ? { id: r.ambulance_id, vehicleNumber: r.vehicle_number, type: r.ambulance_type }
        : null,
    distanceKm: r.distance_km === null ? null : Math.round(r.distance_km * 100) / 100,
    etaMinutes: r.eta_minutes,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

export interface BookingServiceDeps {
  db: Db;
  queue: MessageQueue<BookingEvent>;
  log: Logger;
  averageSpeedKmh: number;
}

export class BookingService {
  constructor(private readonly deps: BookingServiceDeps) {}

  async create(input: CreateBookingInput): Promise<BookingWithHistory> {
    const id = await withTransaction(this.deps.db, async (c) => {
      const { rows } = await c.query<{ id: number }>(
        `INSERT INTO bookings (patient_name, phone, pickup_lat, pickup_lng, destination_hospital, priority)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [input.patientName, input.phone, input.pickup.lat, input.pickup.lng, input.destinationHospital, input.priority],
      );
      const bookingId = rows[0]!.id;
      await recordStatus(c, bookingId, null, 'requested');
      return bookingId;
    });
    return this.get(id);
  }

  async list(q: {
    status?: BookingStatus[];
    priority?: Priority[];
    page: number;
    pageSize: number;
    sort?: 'priority' | 'recent';
  }): Promise<{ data: Booking[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (q.status?.length) {
      params.push(q.status);
      where.push(`b.status = ANY($${params.length}::booking_status[])`);
    }
    if (q.priority?.length) {
      params.push(q.priority);
      where.push(`b.priority = ANY($${params.length}::booking_priority[])`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      await this.deps.db.query<{ count: number }>(`SELECT COUNT(*) AS count FROM bookings b ${whereSql}`, params)
    ).rows[0]!.count;
    const { rows } = await this.deps.db.query<BookingRow>(
      `${SELECT_BOOKING} ${whereSql}
       ORDER BY ${q.sort === 'recent' ? 'b.updated_at DESC, b.id DESC' : `${PRIORITY_RANK}, b.created_at ASC, b.id ASC`}
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return {
      data: rows.map(toBooking),
      pagination: { page: q.page, pageSize: q.pageSize, total, totalPages: Math.ceil(total / q.pageSize) },
    };
  }

  async get(id: number): Promise<BookingWithHistory> {
    const { rows } = await this.deps.db.query<BookingRow>(`${SELECT_BOOKING} WHERE b.id = $1`, [id]);
    const row = rows[0];
    if (!row) throw notFound(`Booking ${id}`);
    const history = await this.deps.db.query<{ from_status: BookingStatus | null; to_status: BookingStatus; changed_at: Date }>(
      `SELECT from_status, to_status, changed_at FROM booking_status_history
       WHERE booking_id = $1 ORDER BY changed_at, id`,
      [id],
    );
    return {
      ...toBooking(row),
      history: history.rows.map(
        (h): StatusChange => ({ from: h.from_status, to: h.to_status, at: h.changed_at.toISOString() }),
      ),
    };
  }

  /**
   * Assigns the nearest suitable free ambulance.
   *
   * Concurrency: the booking row is locked first (so the same booking can't be
   * assigned twice), then every available ambulance is locked in id order
   * (consistent order → no deadlocks). A concurrent assign blocks until this
   * transaction commits and then re-reads which ambulances are still
   * available. The guarded UPDATE and the partial unique index on
   * bookings(ambulance_id) are further backstops.
   */
  async assign(id: number): Promise<BookingWithHistory> {
    const event = await withTransaction(this.deps.db, async (c) => {
      const booking = (await c.query<BookingRow>(`${SELECT_BOOKING} WHERE b.id = $1 FOR UPDATE OF b`, [id])).rows[0];
      if (!booking) throw notFound(`Booking ${id}`);
      const check = checkTransition(booking.status, 'assigned', { allowAssign: true });
      if (!check.ok) {
        throw conflict(
          'invalid_transition',
          booking.status === 'requested' ? check.reason : `Booking is already ${booking.status}; it can't be assigned.`,
        );
      }

      const { rows: free } = await c.query<{ id: number; type: AmbulanceType; lat: number; lng: number; vehicle_number: string }>(
        `SELECT id, type, lat, lng, vehicle_number FROM ambulances
         WHERE status = 'available' ORDER BY id FOR UPDATE`,
      );
      const pick = pickAmbulance(free, { lat: booking.pickup_lat, lng: booking.pickup_lng }, booking.priority);
      if (!pick) throw conflict('no_ambulance_available', 'No ambulance is available right now. Try again shortly.');

      const claimed = await c.query(
        `UPDATE ambulances SET status = 'busy', updated_at = now() WHERE id = $1 AND status = 'available'`,
        [pick.ambulance.id],
      );
      if (claimed.rowCount !== 1) {
        throw conflict('ambulance_taken', 'That ambulance was just taken by another booking. Try again.');
      }

      const etaMinutes = estimateEtaMinutes(pick.distanceKm, this.deps.averageSpeedKmh);
      await c.query(
        `UPDATE bookings SET status = 'assigned', ambulance_id = $2, distance_km = $3, eta_minutes = $4, updated_at = now()
         WHERE id = $1`,
        [id, pick.ambulance.id, pick.distanceKm, etaMinutes],
      );
      await recordStatus(c, id, booking.status, 'assigned');

      const e: BookingEvent = {
        type: 'booking.assigned',
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        bookingId: id,
        patientName: booking.patient_name,
        phone: booking.phone,
        priority: booking.priority,
        ambulance: { vehicleNumber: pick.ambulance.vehicle_number, type: pick.ambulance.type },
        etaMinutes,
      };
      return e;
    });
    await this.publish(event);
    return this.get(id);
  }

  /** Moves a booking to `target`, or to its next status when `target` is omitted. */
  async transition(id: number, target?: BookingStatus): Promise<BookingWithHistory> {
    const event = await withTransaction(this.deps.db, async (c) => {
      const booking = (await c.query<BookingRow>(`${SELECT_BOOKING} WHERE b.id = $1 FOR UPDATE OF b`, [id])).rows[0];
      if (!booking) throw notFound(`Booking ${id}`);
      const check = checkTransition(booking.status, target);
      if (!check.ok) throw conflict('invalid_transition', check.reason);
      const to = check.to;

      await c.query(`UPDATE bookings SET status = $2, updated_at = now() WHERE id = $1`, [id, to]);
      await recordStatus(c, id, booking.status, to);

      if (booking.ambulance_id !== null) {
        if (to === 'at_pickup') {
          // The ambulance is now where the patient is.
          await c.query(`UPDATE ambulances SET lat = $2, lng = $3, updated_at = now() WHERE id = $1`, [
            booking.ambulance_id,
            booking.pickup_lat,
            booking.pickup_lng,
          ]);
        }
        if (releasesAmbulance(to)) {
          await c.query(`UPDATE ambulances SET status = 'available', updated_at = now() WHERE id = $1`, [
            booking.ambulance_id,
          ]);
        }
      }

      if (to !== 'completed') return null;
      const e: BookingEvent = {
        type: 'booking.completed',
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        bookingId: id,
        patientName: booking.patient_name,
        phone: booking.phone,
        destinationHospital: booking.destination_hospital,
      };
      return e;
    });
    if (event) await this.publish(event);
    return this.get(id);
  }

  /**
   * Published after the transaction commits, so consumers never see an event
   * for a change that rolled back. A crash between commit and publish would
   * lose the event; a transactional outbox would close that gap.
   */
  private async publish(event: BookingEvent): Promise<void> {
    try {
      await this.deps.queue.send(event);
    } catch (err) {
      this.deps.log.error({ err, event }, 'failed to publish booking event');
    }
  }
}

async function recordStatus(c: pg.PoolClient, bookingId: number, from: BookingStatus | null, to: BookingStatus) {
  await c.query(`INSERT INTO booking_status_history (booking_id, from_status, to_status) VALUES ($1, $2, $3)`, [
    bookingId,
    from,
    to,
  ]);
}
