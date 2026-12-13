'use client';

import { useEffect, useState } from 'react';
import { CANCELLABLE, NEXT_ACTION, NEXT_STATUS, type Booking, type BookingStatus } from '@/lib/types';
import { nearestArea } from '@/lib/places';

function minutesAgo(iso: string): string {
  const m = Math.floor((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ${m % 60} min ago`;
}

interface Props {
  booking: Booking;
  error: string | undefined;
  busy: boolean;
  onAssign: () => void;
  onAdvance: (status: BookingStatus) => void;
  onDismissError: () => void;
}

export function BookingCard({ booking: b, error, busy, onAssign, onAdvance, onDismissError }: Props) {
  // Two-step cancel instead of window.confirm, so nothing blocks the page.
  const [confirmCancel, setConfirmCancel] = useState(false);
  useEffect(() => {
    if (!confirmCancel) return;
    const t = setTimeout(() => setConfirmCancel(false), 4000);
    return () => clearTimeout(t);
  }, [confirmCancel]);

  const next = NEXT_ACTION[b.status];

  return (
    <article className={`card p-${b.priority}`} data-testid={`booking-${b.id}`} aria-busy={busy}>
      <header>
        <span className={`prio prio-${b.priority}`}>{b.priority}</span>
        <span className="card-id">#{b.id}</span>
        <time className="muted" dateTime={b.createdAt} title={new Date(b.createdAt).toLocaleString()}>
          {minutesAgo(b.createdAt)}
        </time>
      </header>
      <h3>{b.patientName}</h3>
      <p className="muted small">{b.phone}</p>
      <p className="route">
        <span title={`${b.pickup.lat.toFixed(4)}, ${b.pickup.lng.toFixed(4)}`}>{nearestArea(b.pickup)}</span>
        <span aria-hidden> → </span>
        <span>{b.destinationHospital}</span>
      </p>
      {b.ambulance && (
        <p className="unit">
          <strong>{b.ambulance.vehicleNumber}</strong> <span className={`type type-${b.ambulance.type}`}>{b.ambulance.type}</span>
          {b.distanceKm !== null && <span className="muted"> · {b.distanceKm} km</span>}
          {b.etaMinutes !== null && b.status === 'assigned' && <span className="muted"> · ETA ~{b.etaMinutes} min</span>}
        </p>
      )}

      {error && (
        <div className="card-error" role="alert">
          {error}
          <button type="button" className="card-error-dismiss" onClick={onDismissError} aria-label="Dismiss error">
            ×
          </button>
        </div>
      )}

      <div className="actions">
        {b.status === 'requested' && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={onAssign}>
            {busy ? 'Assigning…' : 'Assign nearest'}
          </button>
        )}
        {next && (
          <button type="button" className="btn" disabled={busy} onClick={() => {
              const to = NEXT_STATUS[b.status];
              if (to) onAdvance(to);
            }}>
            {busy ? 'Updating…' : next}
          </button>
        )}
        {CANCELLABLE.includes(b.status) &&
          (confirmCancel ? (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => {
                setConfirmCancel(false);
                onAdvance('cancelled');
              }}
            >
              Confirm cancel
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setConfirmCancel(true)}>
              Cancel
            </button>
          ))}
      </div>
    </article>
  );
}
