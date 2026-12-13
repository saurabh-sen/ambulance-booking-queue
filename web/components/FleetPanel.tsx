import type { Ambulance } from '@/lib/types';

export function FleetPanel({ ambulances }: { ambulances: Ambulance[] }) {
  return (
    <section className="panel" aria-label="Fleet">
      <h2>Fleet</h2>
      <ul className="fleet">
        {ambulances.map((a) => (
          <li key={a.id} data-testid={`ambulance-${a.vehicleNumber}`} data-status={a.status}>
            <span className={`dot ${a.status === 'available' ? 'dot-free' : 'dot-busy'}`} aria-hidden />
            <span className="veh">{a.vehicleNumber}</span>
            <span className={`type type-${a.type}`}>{a.type}</span>
            <span className="muted small">{a.status === 'available' ? 'free' : `on #${a.activeBookingId ?? '?'}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
