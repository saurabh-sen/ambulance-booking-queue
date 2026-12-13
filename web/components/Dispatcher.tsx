'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { ACTIVE_STATUSES, PRIORITY_RANK, STATUS_LABEL, type Ambulance, type Booking, type BookingStatus } from '@/lib/types';
import { BookingCard } from './BookingCard';
import { BookingForm } from './BookingForm';
import { FleetPanel } from './FleetPanel';

const POLL_MS = 3000;

export function Dispatcher() {
  const [bookings, setBookings] = useState<Booking[] | null>(null);
  const [ambulances, setAmbulances] = useState<Ambulance[]>([]);
  const [closed, setClosed] = useState<Booking[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  // Errors remember the booking status they happened in, so they can be dropped once it moves on.
  const [cardErrors, setCardErrors] = useState<Record<number, { message: string; status: BookingStatus }>>({});
  const [pending, setPending] = useState<Record<number, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);
  const rerun = useRef(false);

  const refresh = useCallback(async (): Promise<void> => {
    // If a poll is already running, run once more when it finishes so a
    // refresh requested right after an action is never dropped.
    if (inFlight.current) {
      rerun.current = true;
      return;
    }
    inFlight.current = true;
    try {
      const [active, fleet, done] = await Promise.all([api.activeBookings(), api.ambulances(), api.recentClosed()]);
      setBookings(active);
      // An error no longer applies once its booking has moved on or left the board.
      setCardErrors((errs) => {
        const live = new Map(active.map((b) => [b.id, b.status]));
        const kept = Object.entries(errs).filter(([id, e]) => live.get(Number(id)) === e.status);
        return kept.length === Object.keys(errs).length ? errs : Object.fromEntries(kept);
      });
      setAmbulances(fleet);
      setClosed(done.data);
      setLoadError(null);
      setLastUpdated(new Date());
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Failed to load the board.');
    } finally {
      inFlight.current = false;
      if (rerun.current) {
        rerun.current = false;
        void refresh();
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  const act = useCallback(
    async (
      id: number,
      fromStatus: BookingStatus,
      action: () => Promise<Booking>,
      success: (b: Booking) => string,
    ) => {
      setPending((p) => ({ ...p, [id]: true }));
      setCardErrors((e) => {
        const { [id]: _, ...rest } = e;
        return rest;
      });
      try {
        const b = await action();
        setNotice(success(b));
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : 'Something went wrong.';
        setCardErrors((e) => ({ ...e, [id]: { message: msg, status: fromStatus } }));
      } finally {
        setPending((p) => ({ ...p, [id]: false }));
        await refresh();
      }
    },
    [refresh],
  );

  const onAssign = (id: number) =>
    act(id, 'requested', () => api.assign(id), (b) =>
      `Booking #${b.id}: ${b.ambulance?.vehicleNumber} (${b.ambulance?.type}) assigned, ETA ~${b.etaMinutes} min.`,
    );
  const onAdvance = (id: number, from: BookingStatus, status?: BookingStatus) =>
    act(id, from, () => api.advance(id, status), (b) => `Booking #${b.id} is now ${STATUS_LABEL[b.status].toLowerCase()}.`);

  const byStatus = (s: BookingStatus) =>
    (bookings ?? [])
      .filter((b) => b.status === s)
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt.localeCompare(b.createdAt));

  const criticalWaiting = (bookings ?? []).filter((b) => b.priority === 'critical' && b.status === 'requested').length;
  const free = ambulances.filter((a) => a.status === 'available').length;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            +
          </span>
          <div>
            <h1>RapidDispatch</h1>
            <p className="muted">Hyderabad control room</p>
          </div>
        </div>
        <dl className="stats">
          <div>
            <dt>Active</dt>
            <dd data-testid="stat-active">{bookings?.length ?? '–'}</dd>
          </div>
          <div className={criticalWaiting ? 'stat-alert' : ''}>
            <dt>Critical waiting</dt>
            <dd data-testid="stat-critical">{criticalWaiting}</dd>
          </div>
          <div>
            <dt>Ambulances free</dt>
            <dd data-testid="stat-free">
              {free}/{ambulances.length}
            </dd>
          </div>
        </dl>
        <div className={`live ${loadError ? 'live-down' : ''}`} aria-live="polite">
          <span className="dot" />
          {loadError ? 'Offline' : lastUpdated ? `Live · ${lastUpdated.toLocaleTimeString()}` : 'Connecting…'}
        </div>
      </header>

      {loadError && (
        <div className="banner banner-error" role="alert">
          {loadError} Retrying every {POLL_MS / 1000}s.
        </div>
      )}
      {notice && (
        <div className="banner banner-ok toast" role="status">
          {notice}
        </div>
      )}

      <main className="layout">
        <aside className="side">
          <BookingForm
            onCreated={(b) => {
              setNotice(`Booking #${b.id} created for ${b.patientName}.`);
              void refresh();
            }}
          />
          <FleetPanel ambulances={ambulances} />
        </aside>

        <section className="board" aria-label="Active bookings">
          {ACTIVE_STATUSES.map((s) => {
            const items = byStatus(s);
            return (
              <div key={s} className={`column col-${s}`} data-testid={`column-${s}`}>
                <h2>
                  <span className={`status-dot s-${s}`} />
                  {STATUS_LABEL[s]}
                  <span className="count">{items.length}</span>
                </h2>
                {bookings === null ? (
                  <p className="empty">Loading…</p>
                ) : items.length === 0 ? (
                  <p className="empty">None</p>
                ) : (
                  items.map((b) => (
                    <BookingCard
                      key={b.id}
                      booking={b}
                      error={cardErrors[b.id]?.message}
                      busy={!!pending[b.id]}
                      onAssign={() => onAssign(b.id)}
                      onAdvance={(status) => onAdvance(b.id, b.status, status)}
                      onDismissError={() =>
                        setCardErrors((e) => {
                          const { [b.id]: _, ...rest } = e;
                          return rest;
                        })
                      }
                    />
                  ))
                )}
              </div>
            );
          })}
        </section>
      </main>

      <section className="closed" aria-label="Recently closed bookings">
        <h2>Recently closed</h2>
        {closed.length === 0 ? (
          <p className="empty">No completed or cancelled bookings yet.</p>
        ) : (
          <ul>
            {closed.map((b) => (
                <li key={b.id}>
                  <span className={`pill s-${b.status}`}>{STATUS_LABEL[b.status]}</span> #{b.id} {b.patientName} →{' '}
                  {b.destinationHospital}
                  {b.ambulance ? ` · ${b.ambulance.vehicleNumber}` : ''}
                </li>
              ))}
          </ul>
        )}
      </section>
    </div>
  );
}
