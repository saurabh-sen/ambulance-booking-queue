/**
 * Parses CORS_ORIGIN: a comma-separated list of origins. An entry containing
 * `*` is a wildcard pattern, e.g. `https://rapiddispatch-*.vercel.app` for
 * Vercel preview deployments. `*` alone allows any origin.
 */
export function parseCorsOrigins(value: string): Array<string | RegExp> | true {
  const entries = value
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (entries.includes('*')) return true;
  return entries.map((e) => {
    if (!e.includes('*')) return e;
    const escaped = e.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[a-z0-9-]+');
    return new RegExp(`^${escaped}$`);
  });
}
