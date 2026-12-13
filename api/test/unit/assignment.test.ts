import { describe, expect, it } from 'vitest';
import { estimateEtaMinutes, haversineKm, pickAmbulance, type Candidate } from '../../src/domain/assignment.js';

// Pickup at Hyderabad city centre.
const pickup = { lat: 17.385, lng: 78.4867 };

const near = (id: number, type: 'ALS' | 'BLS', dLat: number): Candidate => ({
  id,
  type,
  lat: pickup.lat + dLat,
  lng: pickup.lng,
});

describe('haversineKm', () => {
  it('is zero for the same point', () => {
    expect(haversineKm(pickup, pickup)).toBe(0);
  });

  it('matches a known distance (Charminar → HITEC City ≈ 14 km)', () => {
    const d = haversineKm({ lat: 17.3616, lng: 78.4747 }, { lat: 17.4435, lng: 78.3772 });
    expect(d).toBeGreaterThan(13);
    expect(d).toBeLessThan(15);
  });

  it('is symmetric', () => {
    const a = { lat: 17.44, lng: 78.35 };
    expect(haversineKm(a, pickup)).toBeCloseTo(haversineKm(pickup, a), 10);
  });
});

describe('pickAmbulance', () => {
  it('returns null when nothing is free', () => {
    expect(pickAmbulance([], pickup, 'critical')).toBeNull();
    expect(pickAmbulance([], pickup, 'normal')).toBeNull();
  });

  it('critical: picks a farther ALS over a nearer BLS', () => {
    const r = pickAmbulance([near(1, 'BLS', 0.01), near(2, 'ALS', 0.1)], pickup, 'critical');
    expect(r?.ambulance.id).toBe(2);
  });

  it('critical: picks the nearest ALS among several ALS', () => {
    const r = pickAmbulance(
      [near(1, 'ALS', 0.2), near(2, 'BLS', 0.001), near(3, 'ALS', 0.05)],
      pickup,
      'critical',
    );
    expect(r?.ambulance.id).toBe(3);
  });

  it('critical: falls back to the nearest BLS when no ALS is free', () => {
    const r = pickAmbulance([near(1, 'BLS', 0.2), near(2, 'BLS', 0.05)], pickup, 'critical');
    expect(r?.ambulance.id).toBe(2);
  });

  it.each(['urgent', 'normal'] as const)('%s: picks the nearest of any type', (priority) => {
    const r = pickAmbulance([near(1, 'ALS', 0.1), near(2, 'BLS', 0.02)], pickup, priority);
    expect(r?.ambulance.id).toBe(2);
    const r2 = pickAmbulance([near(1, 'ALS', 0.02), near(2, 'BLS', 0.1)], pickup, priority);
    expect(r2?.ambulance.id).toBe(1);
  });

  it('breaks distance ties on the lower id', () => {
    const r = pickAmbulance([near(7, 'BLS', 0.05), near(3, 'BLS', 0.05)], pickup, 'normal');
    expect(r?.ambulance.id).toBe(3);
  });

  it('reports the straight-line distance to the chosen ambulance', () => {
    const r = pickAmbulance([near(1, 'BLS', 0.09)], pickup, 'normal');
    expect(r?.distanceKm).toBeCloseTo(10.0, 0);
  });
});

describe('estimateEtaMinutes', () => {
  it('scales with distance at the configured speed', () => {
    // 10 km × 1.4 road factor at 30 km/h = 28 min
    expect(estimateEtaMinutes(10, 30)).toBe(28);
  });

  it('is at least one minute', () => {
    expect(estimateEtaMinutes(0, 30)).toBe(1);
  });
});
