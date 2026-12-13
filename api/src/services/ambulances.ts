import type { Db } from '../db/pool.js';
import type { Ambulance, AmbulanceStatus, AmbulanceType } from '../domain/types.js';

export interface AmbulanceView extends Ambulance {
  activeBookingId: number | null;
}

export async function listAmbulances(db: Db, status?: AmbulanceStatus): Promise<AmbulanceView[]> {
  const { rows } = await db.query<{
    id: number;
    vehicle_number: string;
    type: AmbulanceType;
    lat: number;
    lng: number;
    status: AmbulanceStatus;
    updated_at: Date;
    active_booking_id: number | null;
  }>(
    `SELECT a.*, b.id AS active_booking_id
     FROM ambulances a
     LEFT JOIN bookings b ON b.ambulance_id = a.id
       AND b.status IN ('assigned', 'en_route', 'at_pickup', 'to_hospital')
     WHERE ($1::ambulance_status IS NULL OR a.status = $1)
     ORDER BY a.id`,
    [status ?? null],
  );
  return rows.map((r) => ({
    id: r.id,
    vehicleNumber: r.vehicle_number,
    type: r.type,
    lat: r.lat,
    lng: r.lng,
    status: r.status,
    updatedAt: r.updated_at.toISOString(),
    activeBookingId: r.active_booking_id,
  }));
}
