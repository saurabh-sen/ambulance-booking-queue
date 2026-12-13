import type { AmbulanceType, LatLng, Priority } from './types.js';

const EARTH_RADIUS_KM = 6371;
const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle ("straight-line") distance in kilometres. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
}

export interface Candidate extends LatLng {
  id: number;
  type: AmbulanceType;
}

export interface Pick<C extends Candidate> {
  ambulance: C;
  distanceKm: number;
}

/**
 * Chooses which free ambulance to send.
 *
 * - critical: the nearest ALS if any ALS is free, otherwise the nearest of any type.
 * - urgent / normal: the nearest of any type.
 *
 * Ties on distance break on the lower id so the result is deterministic.
 * Returns null when no candidate is free.
 */
export function pickAmbulance<C extends Candidate>(
  candidates: readonly C[],
  pickup: LatLng,
  priority: Priority,
): Pick<C> | null {
  let pool: readonly C[] = candidates;
  if (priority === 'critical') {
    const als = candidates.filter((c) => c.type === 'ALS');
    if (als.length > 0) pool = als;
  }

  let best: Pick<C> | null = null;
  for (const ambulance of pool) {
    const distanceKm = haversineKm(ambulance, pickup);
    if (
      best === null ||
      distanceKm < best.distanceKm ||
      (distanceKm === best.distanceKm && ambulance.id < best.ambulance.id)
    ) {
      best = { ambulance, distanceKm };
    }
  }
  return best;
}

/**
 * Rough ETA: straight-line distance × a road-winding factor, at an average
 * city speed. Always at least 1 minute.
 */
export function estimateEtaMinutes(distanceKm: number, averageSpeedKmh: number, roadFactor = 1.4): number {
  const minutes = ((distanceKm * roadFactor) / averageSpeedKmh) * 60;
  return Math.max(1, Math.round(minutes));
}
