import { mergeHistory } from '../db/db';
import { KINDS, SCHEMA_VERSION, TRAVEL_MODES, type Entity, type TravelMode } from '../domain/types';

export interface DataFile { app: 'appia'; schemaVersion: number; savedAt: string; entities: Entity[]; photos?: Record<string, string> }
export const makeFile = (entities: Entity[], photos?: Record<string, string>): DataFile =>
  ({ app: 'appia', schemaVersion: SCHEMA_VERSION, savedAt: new Date().toISOString(), entities, ...(photos && { photos }) });

const TEXT: Partial<Record<Entity['kind'], string[]>> = {
  folder: ['name', 'order'], category: ['name', 'color', 'icon', 'order'], trip: ['name', 'startDate', 'endDate'],
  place: ['tripId', 'name', 'openingHours', 'website', 'city'], itinerary: ['tripId', 'name', 'order'],
  day: ['tripId', 'itineraryId', 'order', 'date'], stop: ['tripId', 'dayId', 'order', 'time', 'title', 'mode'],
  leg: ['tripId', 'polyline', 'mode'], expense: ['tripId', 'concept'], photo: ['tripId', 'placeId'], link: ['sharedId', 'fileId', 'photosId'],
};
const NUMS: Partial<Record<Entity['kind'], string[]>> = {
  place: ['lat', 'lng'], leg: ['meters', 'seconds'], expense: ['amount'],
};
const plan = (x: unknown) => {
  if (x === undefined) return true;
  const p = x as { from?: unknown; nodes?: unknown; highlights?: unknown };
  const pt = (q: { lat?: unknown; lng?: unknown } | null) => !!q && Number.isFinite(q.lat) && Number.isFinite(q.lng);
  return typeof p?.from === 'string' && Array.isArray(p.nodes) && Array.isArray(p.highlights)
    && p.nodes.every((n) => pt(n) && typeof n.id === 'string' && Number.isFinite(n.minutes))
    && p.highlights.every((h) => h && pt(h.a) && pt(h.b) && typeof h.id === 'string' && Number.isFinite(h.minutes));
};
const transit = (x: unknown) => {
  if (x === undefined) return true;
  const t = x as { min?: unknown; date?: unknown; shift?: unknown; steps?: unknown } | null;
  return !!t && Number.isFinite(t.min) && Number.isFinite(t.shift) && typeof t.date === 'string' && Array.isArray(t.steps) && t.steps.some((s) => s?.mode !== 'WALK')
    && t.steps.every((s) => s && ['mode', 'line', 'headsign', 'from', 'to'].every((k) => typeof s[k] === 'string') && Number.isFinite(s.start) && Number.isFinite(s.end));
};
function valid(x: unknown): x is Entity {
  const e = x as Record<string, unknown>;
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id || typeof e.updatedAt !== 'number' || typeof e.by !== 'string') return false;
  const kind = e.kind as Entity['kind'];
  return KINDS.includes(kind)
    && (TEXT[kind] ?? []).every((k) => typeof e[k] === 'string')
    && (NUMS[kind] ?? []).every((k) => Number.isFinite(e[k]))
    && plan(e.route) && plan(e.closing) && transit(e.transit)
    && ((kind !== 'stop' && kind !== 'leg') || TRAVEL_MODES.includes(e.mode as TravelMode))
    && (kind !== 'category' || /^#[0-9a-f]{6}$/i.test(e.color as string))
    && (kind !== 'place' || (Array.isArray(e.categoryIds) && !!e.sources && typeof e.sources === 'object'));
}

/** Rechaza el archivo completo si algo no cuadra: es preferible a perder datos en silencio. */
export function parseFile(text: string): DataFile {
  let f: DataFile;
  try { f = JSON.parse(text); } catch { throw new Error('El archivo está dañado o no es JSON.'); }
  if (!['appia', 'ad-iter'].includes(f?.app) || !Array.isArray(f.entities)) throw new Error('No es un archivo de Appia.');
  if (!(f.schemaVersion <= SCHEMA_VERSION)) throw new Error('El archivo es de una versión más nueva de Appia. Actualiza la aplicación.');
  f.entities.forEach((e) => { if (e && typeof e === 'object') mergeHistory(e); });
  const bad = f.entities.filter((e) => !valid(e)).length;
  if (bad) throw new Error(`El archivo tiene ${bad} registros que no se pueden leer.`);
  return f;
}
