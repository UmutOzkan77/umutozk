export const DEADLINE_ISO = '2026-12-20T12:00:00+03:00';
export const DEADLINE_MS = Date.parse(DEADLINE_ISO);

export function isClosed(now = Date.now()) {
  return now >= DEADLINE_MS;
}

export function remaining(now = Date.now()) {
  const minutes = Math.max(0, Math.ceil((DEADLINE_MS - now) / 60_000));
  return { days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60), minutes: minutes % 60 };
}
