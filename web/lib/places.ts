/** Made-up quick-pick locations and hospitals around Hyderabad. */
export const AREAS = [
  { name: 'Secunderabad', lat: 17.4399, lng: 78.4983 },
  { name: 'Banjara Hills', lat: 17.4126, lng: 78.4392 },
  { name: 'Madhapur', lat: 17.4483, lng: 78.3915 },
  { name: 'Gachibowli', lat: 17.4401, lng: 78.3489 },
  { name: 'Kukatpally', lat: 17.4948, lng: 78.3996 },
  { name: 'Charminar', lat: 17.3616, lng: 78.4747 },
  { name: 'LB Nagar', lat: 17.3457, lng: 78.5522 },
  { name: 'Uppal', lat: 17.4062, lng: 78.5591 },
  { name: 'Mehdipatnam', lat: 17.3959, lng: 78.4331 },
  { name: 'Kompally', lat: 17.5355, lng: 78.4857 },
] as const;

export const HOSPITALS = [
  'Deccan General Hospital',
  'Lakeview Multispeciality',
  'Charminar City Hospital',
  'Hitech Care Institute',
  'Secunderabad Heart Centre',
] as const;

/** Name of the closest quick-pick area, for display ("near Madhapur"). */
export function nearestArea(p: { lat: number; lng: number }): string {
  let best: { name: string; d: number } | null = null;
  for (const a of AREAS) {
    const d = (a.lat - p.lat) ** 2 + (a.lng - p.lng) ** 2;
    if (!best || d < best.d) best = { name: a.name, d };
  }
  // ~0.01° ≈ 1 km; beyond that say "near".
  if (!best) return `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}`;
  return best.d < 0.0001 ? best.name : `near ${best.name}`;
}
