import type { Day, Leg, Place, RoutePlan, Stop, TravelMode } from './types';
import { samePoint, type Point } from './geo';
import { formatDuration, formatTime, parseTime } from './format';

const c = (n: number) => n.toFixed(5);
export const pointKey = (p: Point) => `${c(p.lat)},${c(p.lng)}`;
/** La clave depende de los puntos y el medio: si cambian, el tramo guardado deja de coincidir. */
export const legId = (tripId: string, mode: TravelMode, a: Point, b: Point, via: Point[] = []) =>
  `leg|${tripId}|${mode}|${pointKey(a)}|${pointKey(b)}${via.length ? `|${via.map(pointKey).join(';')}` : ''}`;
/** Minutos de pausa en vistas y tramos destacados. */
export const viewMinutes = (p?: RoutePlan) =>
  p ? [...p.nodes.filter((n) => n.type === 'view'), ...p.highlights.filter((h) => h.view)].reduce((s, x) => s + x.minutes, 0) : 0;

/** Momento del que dependen los horarios: salida o, si no se conoce, llegada. */
export interface TransitWhen { date: string; min: number; arrive: boolean }
export interface LegNeed {
  id: string; mode: TravelMode; from: Point; to: Point; via: Point[];
  /** Solo en transporte público. Sin hora no se pueden buscar horarios. */
  when?: TransitWhen;
  /** Clave de los datos a mano, que no dependen de la fecha. */
  manualId: string;
}
/** El horario guardado se buscó para otra hora. */
export const isStale = (need: LegNeed, leg?: Leg) =>
  !!leg?.transit && !!need.when && (leg.transit.min !== need.when.min || leg.transit.arrive !== need.when.arrive);
export interface ScheduledStop {
  stop: Stop; place?: Place;
  start: number | null; estimated: boolean; end: number | null;
  need?: LegNeed; leg?: Leg; plan?: RoutePlan;
  /** Minutos de pausa durante el traslado. */
  pause: number;
}
export interface DaySchedule { stops: ScheduledStop[]; closing?: { need: LegNeed; leg?: Leg; plan?: RoutePlan; pause: number; place: Place; arrive: number | null } }

export function buildSchedule(day: Day, stops: Stop[], places: Map<string, Place>, legs: Map<string, Leg>): DaySchedule {
  let at: Point | undefined = day.startPlaceId ? places.get(day.startPlaceId) : undefined;
  let clock: number | null = null;
  // Una actividad sin duración no dice a qué hora se sale de ella.
  let known = false;
  const out: ScheduledStop[] = [];
  const used = new Set<string>();
  const connect = (to: Point, mode: TravelMode, saved?: RoutePlan, arrive: number | null = null) => {
    if (!at || samePoint(at, to)) return { pause: 0 };
    const ends = { from: { lat: at.lat, lng: at.lng }, to: { lat: to.lat, lng: to.lng } };
    if (mode === 'transit') {
      // Los horarios cambian según la fecha; el mismo trayecto dos veces en un día son dos consultas.
      const manualId = legId(day.tripId, mode, at, to);
      let id = `${manualId}|@${day.date}`;
      while (used.has(id)) id += '+';
      used.add(id);
      const leave = known ? clock : null, min = leave ?? arrive;
      const need: LegNeed = { id, manualId, mode, via: [], ...ends, ...(min !== null && { when: { date: day.date, min: Math.round(min), arrive: leave === null } }) };
      return { need, leg: legs.get(id) ?? legs.get(manualId), pause: 0 };
    }
    const plan = saved?.from === pointKey(at) ? saved : undefined;
    const via = (plan?.nodes ?? []).map((n) => ({ lat: n.lat, lng: n.lng }));
    const id = legId(day.tripId, mode, at, to, via);
    const need: LegNeed = { id, manualId: id, mode, via, ...ends };
    return { need, leg: legs.get(need.id), plan, pause: viewMinutes(plan) };
  };
  for (const stop of stops) {
    const place = stop.placeId ? places.get(stop.placeId) : undefined;
    const fixed = parseTime(stop.time);
    const link = place ? connect(place, stop.mode, stop.route, fixed) : { pause: 0 };
    // Sin tramo calculado no se inventa una hora de llegada.
    const reach: number | null = clock === null || (link.need && !link.leg) ? null : clock + (link.leg?.seconds ?? 0) / 60 + link.pause;
    const start: number | null = fixed ?? reach;
    const end: number | null = start === null ? null : start + (stop.minutes ?? 0);
    out.push({ stop, place, start, estimated: fixed === null, end, ...link });
    clock = end;
    known = stop.minutes !== null && (fixed !== null || known);
    if (place) at = place;
  }
  const last = places.get(day.endPlaceId ?? day.lodgingPlaceId ?? '');
  if (last && out.length) {
    const link = connect(last, stops[stops.length - 1].mode, day.closing);
    if (link.need) {
      return { stops: out, closing: { need: link.need, leg: link.leg, plan: link.plan, pause: link.pause, place: last, arrive: clock !== null && link.leg ? clock + link.leg.seconds / 60 + link.pause : null } };
    }
  }
  return { stops: out };
}

export interface Notice { stopId?: string; level: 'error' | 'warn'; text: string }
export type OpenCheck = (place: Place, date: string, start: number, end: number) => 'open' | 'closed' | 'partial' | 'unknown';

const LONG_LEG: Record<TravelMode, number> = { car: 150, foot: 40, bike: 60, transit: 120 };
const LONG_DRIVING_DAY = 300;

export function findNotices(day: Day, s: DaySchedule, check?: OpenCheck): Notice[] {
  const out: Notice[] = [];
  const name = (x: ScheduledStop) => x.stop.title || x.place?.name || 'Actividad';
  let driving = 0;
  const long = (leg: Leg | undefined, stopId?: string) => {
    if (!leg) return;
    const min = leg.seconds / 60;
    if (leg.mode === 'car') driving += min;
    if (min > LONG_LEG[leg.mode]) out.push({ stopId, level: 'warn', text: `Traslado largo: ${formatDuration(min)}.` });
  };
  s.stops.forEach((x, i) => {
    const prev = s.stops[i - 1];
    const id = x.stop.id;
    if (prev && prev.end !== null && x.start !== null && !x.estimated) {
      const travel = (x.leg?.seconds ?? 0) / 60 + x.pause;
      if (x.start < prev.end) {
        out.push({ stopId: id, level: 'error', text: `Empieza a las ${formatTime(x.start)}, pero «${name(prev)}» termina a las ${formatTime(prev.end)}.` });
      } else if (Math.round(x.start) < Math.floor(prev.end + travel)) {
        out.push({ stopId: id, level: 'error', text: `El traslado no cabe: llegarías a las ${formatTime(prev.end + travel)}.` });
      }
    }
    long(x.leg, id);
    if (x.end !== null && x.end > 1440 && !(prev && prev.end !== null && prev.end > 1440)) {
      out.push({ stopId: id, level: 'warn', text: 'La jornada pasa de medianoche.' });
    }
    if (check && x.place?.openingHours && day.date && x.start !== null && x.start < 1440) {
      const r = check(x.place, day.date, x.start, Math.min(x.end ?? x.start, 1440));
      if (r === 'closed') out.push({ stopId: id, level: 'warn', text: `Podría estar cerrado a las ${formatTime(x.start)}.` });
      if (r === 'partial') out.push({ stopId: id, level: 'warn', text: 'Podría cerrar antes de que termine la visita.' });
    }
  });
  long(s.closing?.leg);
  if (driving > LONG_DRIVING_DAY) out.push({ level: 'warn', text: `Mucha conducción en el día: ${formatDuration(driving)}.` });
  return out;
}
