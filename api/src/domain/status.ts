import type { BookingStatus } from './types.js';

/** The only forward path a booking may take. */
export const STATUS_FLOW = [
  'requested',
  'assigned',
  'en_route',
  'at_pickup',
  'to_hospital',
  'completed',
] as const satisfies readonly BookingStatus[];

/** Statuses from which a booking may still be cancelled. */
export const CANCELLABLE: ReadonlySet<BookingStatus> = new Set([
  'requested',
  'assigned',
  'en_route',
  'at_pickup',
]);

/** Statuses during which an ambulance is committed to the booking. */
export const ACTIVE_WITH_AMBULANCE: readonly BookingStatus[] = [
  'assigned',
  'en_route',
  'at_pickup',
  'to_hospital',
];

export const TERMINAL: ReadonlySet<BookingStatus> = new Set(['completed', 'cancelled']);

export function isTerminal(status: BookingStatus): boolean {
  return TERMINAL.has(status);
}

/** The next status in the forward flow, or null if there is none. */
export function nextStatus(current: BookingStatus): BookingStatus | null {
  const i = (STATUS_FLOW as readonly BookingStatus[]).indexOf(current);
  if (i === -1 || i === STATUS_FLOW.length - 1) return null;
  return STATUS_FLOW[i + 1] ?? null;
}

export function canTransition(from: BookingStatus, to: BookingStatus): boolean {
  if (to === 'cancelled') return CANCELLABLE.has(from);
  return nextStatus(from) === to;
}

export type TransitionCheck =
  | { ok: true; to: BookingStatus }
  | { ok: false; reason: string };

/**
 * Validates a requested move. `target` undefined means "advance to the next
 * status". Moving to `assigned` is valid by the state machine, but must go
 * through the assignment endpoint so an ambulance is attached — callers that
 * can't attach one pass `allowAssign: false`.
 */
export function checkTransition(
  from: BookingStatus,
  target: BookingStatus | undefined,
  opts: { allowAssign: boolean } = { allowAssign: false },
): TransitionCheck {
  const to = target ?? nextStatus(from);
  if (to === null) {
    return { ok: false, reason: `Booking is ${from}; there is no next status.` };
  }
  if (!canTransition(from, to)) {
    if (to === from) {
      return { ok: false, reason: `Booking is already ${from}.` };
    }
    if (to === 'cancelled') {
      return { ok: false, reason: `Booking cannot be cancelled once it is ${from}.` };
    }
    return { ok: false, reason: `Cannot move booking from ${from} to ${to}.` };
  }
  if (to === 'assigned' && !opts.allowAssign) {
    return {
      ok: false,
      reason: 'Use POST /bookings/:id/assign to assign an ambulance.',
    };
  }
  return { ok: true, to };
}

/** Whether entering `status` should release the booking's ambulance. */
export function releasesAmbulance(status: BookingStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}
