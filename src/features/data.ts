import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { create, db, orderEnd, patch, put, remove, restore, removeCascade, sorted } from '../db/db';
import type { Category, Day, Entity, Expense, Itinerary, Leg, Photo, Place, Stop, StopKind, TravelMode, Trip } from '../domain/types';
import { buildSchedule, findNotices, isStale, type DaySchedule, type LegNeed, type Notice, type OpenCheck } from '../domain/schedule';
import { addDays } from '../domain/format';
import { route, type Found } from '../services/open';
import { NoTransit, transitRoute } from '../services/transit';
import { loadOpenCheck } from '../services/openingHours';
import { toast } from '../ui/kit';

export const DAY_COLORS = ['#d6402b', '#1769aa', '#2e7d4f', '#7b3fa0', '#c2570c', '#0b7d8c', '#b3246b', '#5a6b12', '#3f51b5', '#8c4a2f'];
export const MODES: Record<TravelMode, { label: string; icon: string }> = { car: { label: 'En auto', icon: 'car' }, foot: { label: 'A pie', icon: 'foot' }, bike: { label: 'En bicicleta', icon: 'bike' }, transit: { label: 'En transporte público', icon: 'transport' } };
export const STOP_KINDS: Record<StopKind, { label: string; icon: string }> = {
  visit: { label: 'Visita', icon: 'pin' }, lunch: { label: 'Almuerzo', icon: 'lunch' }, dinner: { label: 'Cena', icon: 'dinner' },
  break: { label: 'Descanso', icon: 'coffee' }, transfer: { label: 'Traslado', icon: 'route' }, lodging: { label: 'Alojamiento', icon: 'bed' }, other: { label: 'Otra actividad', icon: 'clock' },
};

export function useCategories(): Category[] {
  return useLiveQuery(async () => sorted((await db.entities.where('kind').equals('category').toArray()).filter((e) => !e.deletedAt) as Category[]), []) ?? EMPTY;
}
const EMPTY: Category[] = [];
let checkCache: OpenCheck | undefined;

export interface TripData {
  trip: Trip; places: Place[]; placeMap: Map<string, Place>; itineraries: Itinerary[]; days: Day[]; stops: Map<string, Stop[]>;
  legs: Map<string, Leg>; expenses: Expense[]; photos: Photo[]; categories: Map<string, Category>;
  schedules: Map<string, DaySchedule>; notices: Map<string, Notice[]>;
}
/** undefined = cargando; null = el viaje no existe. */
export function useTrip(tripId: string): TripData | null | undefined {
  const raw = useLiveQuery(async () => {
    const [trip, list] = await Promise.all([db.entities.get(tripId), db.entities.where('tripId').equals(tripId).toArray()]);
    return { trip: trip?.kind === 'trip' && !trip.deletedAt ? trip : null, list: list.filter((e) => !e.deletedAt) };
  }, [tripId]);
  const cats = useCategories();
  const [check, setCheck] = useState<OpenCheck | undefined>(() => checkCache);
  const needsCheck = !!raw?.list.some((e) => e.kind === 'place' && e.openingHours);
  useEffect(() => {
    if (needsCheck && !check) loadOpenCheck().then((c) => { checkCache = c; setCheck(() => c); }).catch(() => {});
  }, [needsCheck, check]);

  return useMemo(() => {
    if (!raw) return undefined;
    if (!raw.trip) return null;
    const of = <T extends Entity>(k: T['kind']) => raw.list.filter((e) => e.kind === k) as unknown as T[];
    const places = of<Place>('place').sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const placeMap = new Map(places.map((p) => [p.id, p]));
    const legs = new Map(of<Leg>('leg').map((l) => [l.id, l]));
    const days = sorted(of<Day>('day'));
    const stops = new Map<string, Stop[]>(days.map((d) => [d.id, []]));
    for (const s of sorted(of<Stop>('stop'))) stops.get(s.dayId)?.push(s);
    const schedules = new Map(days.map((d) => [d.id, buildSchedule(d, stops.get(d.id)!, placeMap, legs)]));
    return {
      trip: raw.trip, places, placeMap, legs, days, stops, schedules, itineraries: sorted(of<Itinerary>('itinerary')),
      expenses: of<Expense>('expense').sort((a, b) => (a.date < b.date ? 1 : -1)), photos: of<Photo>('photo'),
      categories: new Map(cats.map((c) => [c.id, c])),
      notices: new Map(days.map((d) => [d.id, findNotices(d, schedules.get(d.id)!, check)])),
    };
  }, [raw, cats, check]);
}

/* ---------- Cálculo de tramos ---------- */
const failures = new Map<string, string>();
/** Trayectos sin horarios publicados: se recuerdan una semana para no repetir consultas inútiles. */
const NONE = 'appia-sin-horarios';
type None = Record<string, { text: string; at: number }>;
const readNone = (): None => {
  try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(NONE) ?? '{}') as None).filter(([, x]) => Date.now() - x.at < 7 * 864e5)); } catch { return {}; }
};
const saveNone = (id: string, text?: string) => {
  const { [id]: old, ...rest } = readNone();
  if (!text && !old) return;
  try { localStorage.setItem(NONE, JSON.stringify(text ? { ...rest, [id]: { text, at: Date.now() } } : rest)); } catch { /* sin espacio: solo se repetiría la consulta */ }
};
if (typeof localStorage !== 'undefined') for (const [id, x] of Object.entries(readNone())) failures.set(id, x.text);
const busy = new Set<string>();
let version = 0;
const subs = new Set<() => void>();
const bump = () => { version++; subs.forEach((f) => f()); };
export const useLegStatus = () => {
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
  return { failure: (id: string) => failures.get(id), busy: (id: string) => busy.has(id) };
};
export async function calcLeg(tripId: string, need: LegNeed) {
  if (busy.has(need.id) || (need.mode === 'transit' && !need.when)) return;
  busy.add(need.id); failures.delete(need.id); bump();
  try {
    const r = need.mode === 'transit' ? await transitRoute(need.from, need.to, need.when!) : await route(need.from, need.to, need.mode, need.via);
    await create('leg', { id: need.id, tripId, mode: need.mode, ...r, source: need.mode === 'transit' ? 'transitous' : 'osrm', calculatedAt: Date.now() });
    saveNone(need.id);
  } catch (e) {
    failures.set(need.id, (e as Error).message);
    if (e instanceof NoTransit) saveNone(need.id, e.message);
  } finally { busy.delete(need.id); bump(); }
}
export const setManualLeg = (tripId: string, need: LegNeed, km: number, minutes: number) =>
  create('leg', { id: need.manualId, tripId, mode: need.mode, meters: km * 1000, seconds: minutes * 60, polyline: '', source: 'manual', calculatedAt: Date.now() });
export function missingLegs(data: TripData, dayIds: string[]): LegNeed[] {
  const out = new Map<string, LegNeed>();
  for (const id of dayIds) {
    const s = data.schedules.get(id);
    for (const x of [...(s?.stops ?? []), s?.closing]) if (x?.need && !x.leg) out.set(x.need.id, x.need);
  }
  return [...out.values()];
}
/** Al actualizar un horario cambian las salidas siguientes del día: se actualizan en cadena, cada una una vez. */
const chain = new Map<string, { until: number; done: Set<string> }>();
const chainKey = (tripId: string, need: LegNeed) => `${tripId}|${need.when?.date}`;
export function refreshLeg(tripId: string, need: LegNeed) {
  chain.set(chainKey(tripId, need), { until: Date.now() + 60000, done: new Set([need.id]) });
  void calcLeg(tripId, need);
}
/** Búsquedas de horarios en espera, por si todavía se está escribiendo la hora o la duración. */
const waiting = new Map<string, { at: string; timer: ReturnType<typeof setTimeout> }>();
/** Calcula lo que falta de los días visibles. Un fallo no se reintenta solo. */
export function useAutoLegs(data: TripData, dayIds: string[]) {
  useEffect(() => {
    if (!navigator.onLine) return;
    const missing = missingLegs(data, dayIds).filter((n) => !failures.has(n.id) && !busy.has(n.id));
    for (const [id, w] of waiting) if (!missing.some((n) => n.id === id && n.when)) { clearTimeout(w.timer); waiting.delete(id); }
    for (const n of missing) {
      if (n.mode !== 'transit') { void calcLeg(data.trip.id, n); continue; }
      if (!n.when) continue;
      const at = `${n.when.min}${n.when.arrive}`, old = waiting.get(n.id);
      if (old?.at === at) continue;
      clearTimeout(old?.timer);
      waiting.set(n.id, { at, timer: setTimeout(() => { waiting.delete(n.id); void calcLeg(data.trip.id, n); }, 2500) });
    }
    for (const id of dayIds) {
      const s = data.schedules.get(id);
      for (const x of [...(s?.stops ?? []), s?.closing]) {
        if (!x?.need || !isStale(x.need, x.leg)) continue;
        const c = chain.get(chainKey(data.trip.id, x.need));
        if (!c || c.until < Date.now() || c.done.has(x.need.id)) continue;
        c.done.add(x.need.id);
        void calcLeg(data.trip.id, x.need);
      }
    }
  });
}

/* ---------- Acciones ---------- */
export async function addTrip(name: string, folderId: string | null = null, startDate = '', endDate = '', description = ''): Promise<string> {
  const t = await create('trip', { name, description, startDate, endDate, folderId, archived: false, currency: 'ARS' });
  const it = await addItinerary(t.id, 'Itinerario principal', []);
  const n = startDate && endDate && endDate >= startDate ? Math.min(60, Math.round((Date.parse(endDate) - Date.parse(startDate)) / 864e5) + 1) : 1;
  let days: Day[] = [];
  for (let i = 0; i < n; i++) days = [...days, await addDay(t.id, it, days, startDate ? addDays(startDate, i) : '')];
  return t.id;
}
export async function addItinerary(tripId: string, name: string, list: Itinerary[]) {
  return (await create('itinerary', { tripId, name, order: orderEnd(list) })).id;
}
export function addDay(tripId: string, itineraryId: string, days: Day[], date?: string) {
  const last = days[days.length - 1];
  return create('day', {
    tripId, itineraryId, order: orderEnd(days), name: '', description: '', date: date ?? (last?.date ? addDays(last.date, 1) : ''),
    startPlaceId: null, endPlaceId: null, lodgingPlaceId: null, notes: '',
  });
}
export function addStop(data: TripData, dayId: string, x: Partial<Stop>) {
  const list = data.stops.get(dayId) ?? [];
  const p = x.placeId ? data.placeMap.get(x.placeId) : undefined;
  return create('stop', {
    tripId: data.trip.id, dayId, order: orderEnd(list), type: 'visit', placeId: null, title: '', time: '', minutes: p?.visitMinutes ?? null,
    mode: list[list.length - 1]?.mode ?? 'car', notes: '', ...x,
  });
}
export const stopTypeFor = (p: Pick<Place, 'categoryIds'>): StopKind =>
  p.categoryIds.includes('cat-almuerzo') ? 'lunch' : p.categoryIds.includes('cat-cena') ? 'dinner' : p.categoryIds.includes('cat-alojamiento') ? 'lodging' : 'visit';
export async function addPlace(tripId: string, f: Pick<Found, 'name' | 'lat' | 'lng'> & Partial<Found>, categoryId: string): Promise<Place> {
  const osm = f.osmId ? { trust: 'verified' as const, source: `https://www.openstreetmap.org/${f.osmId}` } : { trust: 'personal' as const };
  return create('place', {
    tripId, name: f.name, categoryIds: [categoryId], lat: f.lat, lng: f.lng, address: f.address ?? '',
    city: f.city ?? '', state: f.state ?? '', country: f.country ?? '', countryCode: f.countryCode ?? '', description: '', openingHours: '', price: '',
    visitMinutes: null, website: '', notes: '', ...(f.osmId && { osmId: f.osmId }), sources: { coords: osm, ...(f.address && { address: osm }) },
  });
}
export async function toggleVisited(stop: Stop) {
  const visitedAt = stop.visitedAt ? undefined : Date.now();
  await patch('stop', stop.id, { visitedAt });
  if (stop.placeId) await patch('place', stop.placeId, { visitedAt });
}
export async function deleteWithUndo(tripId: string | null, id: string, text: string) {
  const ids = tripId ? await removeCascade(tripId, id) : await remove([id]);
  toast(text, { undo: () => void restore(ids) });
}
export async function moveStops(list: Stop[]) { await put(list); }

/** Reduce la foto antes de guardarla: el original de un celular pesa varios megas. */
export async function addPhoto(tripId: string, placeId: string, file: Blob, name = 'Foto', credit: { caption: string; source: string } | null = null) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('No se pudo leer esa imagen. Prueba con JPG o PNG.'); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.82));
  if (!blob) throw new Error('No se pudo procesar la imagen.');
  const id = crypto.randomUUID();
  await db.blobs.put({ id, blob });
  await create('photo', { id, tripId, placeId, name: name.replace(/\.\w+$/, ''), caption: credit?.caption ?? '', ...(credit && { source: credit.source }) });
}
export const dayTitle = (d: Day, i: number) => `Día ${i + 1}${d.name ? ` · ${d.name}` : ''}`;
export const stopName = (s: Stop, p?: Place) => s.title || p?.name || (s.placeId ? 'Lugar eliminado' : STOP_KINDS[s.type].label);
