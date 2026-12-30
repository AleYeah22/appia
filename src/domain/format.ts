export function parseTime(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return +m[1] * 60 + +m[2];
}
let hour12 = false;
export const setHour12 = (v: boolean) => { hour12 = v; };
export const isHour12 = () => hour12;
/** Formato de guardado, siempre de 24 horas. */
export const toClock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export function formatTime(min: number): string {
  const m = Math.round(min), d = Math.floor(m / 1440), r = ((m % 1440) + 1440) % 1440;
  const text = hour12 ? `${Math.floor(r / 60) % 12 || 12}:${String(r % 60).padStart(2, '0')} ${r < 720 ? 'AM' : 'PM'}` : toClock(r);
  return d > 0 ? `${text} (+${d})` : text;
}
/** Acepta «9», «930», «9:30», «9:30 pm» o «21:30». `pm` decide cuando se usa AM/PM y no se escribe. */
export function readTime(text: string, pm = false): number | null {
  const m = /^\s*(\d{1,2})(?:[:.h]?(\d{2}))?\s*(?:([ap])\.?\s*m?\.?)?\s*$/i.exec(text);
  if (!m) return null;
  let h = +m[1];
  const min = +(m[2] ?? 0), half = m[3]?.toLowerCase();
  if (h > 23 || min > 59 || (half && (h < 1 || h > 12))) return null;
  if (half) h = (h % 12) + (half === 'p' ? 12 : 0);
  else if (hour12 && h >= 1 && h <= 12) h = (h % 12) + (pm ? 12 : 0);
  return h * 60 + min;
}
export function formatDuration(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}
export const formatDistance = (m: number) =>
  m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString('es', { maximumFractionDigits: m < 100000 ? 1 : 0 })} km`;

export function isoDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}
export function formatDate(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', opts);
}
export function ago(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60000);
  if (min < 1) return 'hace un momento';
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'hace 1 día' : `hace ${d} días`;
}
/** Solo http(s): los datos importados podrían traer enlaces peligrosos. */
export function safeUrl(u: string): string | null {
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch { return null; }
}
export const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
