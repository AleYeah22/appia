import type { Transit, TransitStep } from '../domain/types';
import type { TransitWhen } from '../domain/schedule';
import { decodePolyline, encodePolyline, simplify, straightMeters, type Point } from '../domain/geo';
import { addDays, isoDate } from '../domain/format';
import { getJson, ServiceError, spacer, type Route } from './open';

/** No hay servicio conocido para ese trayecto: reintentar enseguida no cambiaría nada. */
export class NoTransit extends ServiceError {}
export interface TransitRoute extends Route { transit: Transit }

/* Transitous: horarios públicos reunidos por voluntarios. Se consulta con moderación y de a una vez. */
const spaced = spacer(1500);
interface End { name: string; lat: number; lng?: number; lon: number }
interface ApiLeg { mode: string; from: End; to: End; startTime: string; endTime: string; routeShortName?: string; headsign?: string; cancelled?: boolean; distance?: number; legGeometry?: { points: string; precision: number } }
interface ApiTrip { startTime: string; endTime: string; duration: number; legs: ApiLeg[] }

const ask = (from: Point, to: Point, utc: number, arrive: boolean): Promise<{ itineraries?: ApiTrip[]; direct?: ApiTrip[] }> => spaced(() => {
  const at = (p: Point) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  const q = new URLSearchParams({ fromPlace: at(from), toPlace: at(to), time: new Date(utc).toISOString().slice(0, 19) + 'Z', numItineraries: '3', ...(arrive && { arriveBy: 'true' }) });
  return getJson(`https://api.transitous.org/api/v5/plan?${q}`, 'El servicio de transporte público');
});

/** Elige el viaje que antes llega (o que más tarde sale) y pasa sus horas a minutos del día. */
export function readTrips(j: { itineraries?: ApiTrip[]; direct?: ApiTrip[] }, utc: number, base: number, arrive: boolean): Omit<TransitRoute, 'transit'> & { steps: TransitStep[]; end: number } {
  const t = Date.parse;
  const trips = (j.itineraries ?? []).filter((i) => i.legs.some((l) => l.mode !== 'WALK') && !i.legs.some((l) => l.cancelled))
    .filter((i) => (arrive ? t(i.endTime) <= utc : t(i.startTime) >= utc - 60000));
  const best = trips.sort((a, b) => (arrive ? t(b.startTime) - t(a.startTime) || t(a.endTime) - t(b.endTime) : t(a.endTime) - t(b.endTime) || t(b.startTime) - t(a.startTime)))[0];
  if (!best) {
    const walk = j.direct?.find((d) => d.legs.every((l) => l.mode === 'WALK'));
    throw new NoTransit(walk ? `Sin transporte público a esa hora. A pie son unos ${Math.round(walk.duration / 60)} min.` : 'No hay horarios publicados para este trayecto.');
  }
  const min = (iso: string) => Math.round(base + (t(iso) - utc) / 60000);
  const line: Point[] = [];
  let meters = 0;
  const steps = best.legs.map((l): TransitStep => {
    const pts = l.legGeometry?.points ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : [l.from, l.to].map((e) => ({ lat: e.lat, lng: e.lon }));
    for (let i = 1; i < pts.length; i++) meters += straightMeters(pts[i - 1], pts[i]);
    line.push(...pts);
    return { mode: l.mode, line: l.routeShortName ?? '', headsign: l.headsign ?? '', from: l.from.name, to: l.to.name, start: min(l.startTime), end: min(l.endTime) };
  });
  const end = t(best.endTime);
  return { meters, seconds: (arrive ? end - t(best.startTime) : end - utc) / 1000, polyline: encodePolyline(simplify(line, 15)), steps, end };
}

const offset = (utc: number, timeZone: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(utc).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(utc / 60000) * 60000;
};
/** Instante real de una hora local del lugar, con su horario de verano. */
export function toUtc(date: string, min: number, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, 0, min);
  return wall - offset(wall - offset(wall, tz), tz);
}
/** Mismo día de la semana, dentro de los próximos siete días. Sin fecha, el próximo miércoles. */
export function sampleDate(date: string, today = isoDate()): string {
  const week = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
  const want = date ? week(date) : 3;
  let d = addDays(today, 1);
  while (week(d) !== want) d = addDays(d, 1);
  return d;
}

export async function transitRoute(from: Point, to: Point, when: TransitWhen): Promise<TransitRoute> {
  const zone = (await import('@photostructure/tz-lookup')).default;
  const tz = zone(from.lat, from.lng);
  const run = async (date: string): Promise<TransitRoute> => {
    const utc = toUtc(date, when.min, tz);
    const { steps, end, ...r } = readTrips(await ask(from, to, utc, when.arrive), utc, when.min, when.arrive);
    return { ...r, transit: { min: when.min, arrive: when.arrive, date, shift: (offset(end, zone(to.lat, to.lng)) - offset(end, tz)) / 60000, steps } };
  };
  if (when.date >= isoDate()) {
    try { return await run(when.date); } catch (e) {
      // 400: la fecha queda fuera de los horarios publicados. Sin resultados: quizá aún no se publicaron.
      if (!(e instanceof NoTransit) && (e as ServiceError).status !== 400) throw e;
    }
  }
  return run(sampleDate(when.date));
}
/** Desde ahora mismo, para el modo viaje. */
export async function transitNow(from: Point, to: Point, now = new Date()): Promise<Route & { steps: TransitStep[] }> {
  return readTrips(await ask(from, to, now.getTime(), false), now.getTime(), now.getHours() * 60 + now.getMinutes(), false);
}
