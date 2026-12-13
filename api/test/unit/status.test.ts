import { describe, expect, it } from 'vitest';
import {
  canTransition,
  checkTransition,
  isTerminal,
  nextStatus,
  releasesAmbulance,
  STATUS_FLOW,
} from '../../src/domain/status.js';
import { BOOKING_STATUSES, type BookingStatus } from '../../src/domain/types.js';

describe('nextStatus', () => {
  it('follows requested → assigned → en_route → at_pickup → to_hospital → completed', () => {
    const path: BookingStatus[] = ['requested'];
    let s: BookingStatus | null = 'requested';
    while ((s = nextStatus(s)) !== null) path.push(s);
    expect(path).toEqual([...STATUS_FLOW]);
  });

  it('has no next status for terminal states', () => {
    expect(nextStatus('completed')).toBeNull();
    expect(nextStatus('cancelled')).toBeNull();
  });
});

describe('canTransition', () => {
  const allowed = new Set([
    'requested>assigned',
    'assigned>en_route',
    'en_route>at_pickup',
    'at_pickup>to_hospital',
    'to_hospital>completed',
    'requested>cancelled',
    'assigned>cancelled',
    'en_route>cancelled',
    'at_pickup>cancelled',
  ]);

  // Exhaustively check every pair so nothing slips through.
  for (const from of BOOKING_STATUSES) {
    for (const to of BOOKING_STATUSES) {
      const key = `${from}>${to}`;
      it(`${allowed.has(key) ? 'allows' : 'rejects'} ${from} → ${to}`, () => {
        expect(canTransition(from, to)).toBe(allowed.has(key));
      });
    }
  }
});

describe('checkTransition', () => {
  it('advances to the next status when no target is given', () => {
    expect(checkTransition('en_route', undefined)).toEqual({ ok: true, to: 'at_pickup' });
  });

  it('rejects skipping a step', () => {
    const r = checkTransition('assigned', 'at_pickup');
    expect(r.ok).toBe(false);
  });

  it('explains a repeated move (e.g. a stale double click)', () => {
    expect(checkTransition('en_route', 'en_route')).toEqual({ ok: false, reason: 'Booking is already en_route.' });
  });

  it('rejects moving backwards', () => {
    expect(checkTransition('to_hospital', 'en_route').ok).toBe(false);
  });

  it('rejects cancelling from to_hospital or later', () => {
    expect(checkTransition('to_hospital', 'cancelled')).toEqual({
      ok: false,
      reason: 'Booking cannot be cancelled once it is to_hospital.',
    });
    expect(checkTransition('completed', 'cancelled').ok).toBe(false);
    expect(checkTransition('cancelled', 'cancelled').ok).toBe(false);
  });

  it('rejects any move out of a terminal state', () => {
    expect(checkTransition('completed', undefined).ok).toBe(false);
    expect(checkTransition('cancelled', undefined).ok).toBe(false);
  });

  it('does not let a generic status change assign (no ambulance attached)', () => {
    const r = checkTransition('requested', undefined);
    expect(r).toEqual({ ok: false, reason: 'Use POST /bookings/:id/assign to assign an ambulance.' });
    expect(checkTransition('requested', 'assigned', { allowAssign: true })).toEqual({
      ok: true,
      to: 'assigned',
    });
  });
});

describe('helpers', () => {
  it('only completed and cancelled are terminal and release the ambulance', () => {
    for (const s of BOOKING_STATUSES) {
      const expected = s === 'completed' || s === 'cancelled';
      expect(isTerminal(s)).toBe(expected);
      expect(releasesAmbulance(s)).toBe(expected);
    }
  });
});
