import type { Category, Entity, Place, TravelMode } from '../domain/types';
import { LIBRARY } from '../domain/types';
import type { Point } from '../domain/geo';
import { cloneTrip, db as mainDb, put, scopeEntities, type AdIterDB } from '../db/db';
import { makeFile, parseFile } from './file';

export function download(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
export const fileName = (s: string) => s.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'viaje';

export const toBase64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};

export const fromBase64 = (b64: string) => new Blob([Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))], { type: 'image/jpeg' });

/** Exporta los viajes indicados, o toda la biblioteca si no se indica ninguno. */
export async function exportJson(tripIds?: string[], d: AdIterDB = mainDb): Promise<string> {
  const library = (await scopeEntities(LIBRARY, d)).filter((e) => !e.deletedAt && e.kind !== 'link');
  const ids = tripIds ?? (await d.entities.where('kind').equals('trip').filter((e) => !e.deletedAt).primaryKeys());
  const inTrips = (await Promise.all(ids.map((id) => scopeEntities(id, d)))).flat().filter((e) => !e.deletedAt);
  const photos: Record<string, string> = {};
  for (const e of inTrips) if (e.kind === 'photo') {
    const b = await d.blobs.get(e.id);
    if (b) photos[e.id] = await toBase64(b.blob);
  }
  const lib = tripIds ? library.filter((e) => e.kind === 'category') : library;
  return JSON.stringify(makeFile([...lib, ...inTrips], photos));
}

/** Importa sin sobrescribir: un viaje que ya existe entra como copia. */
export async function importJson(text: string, d: AdIterDB = mainDb): Promise<string[]> {
  const f = parseFile(text);
  const photos = new Map(Object.entries(f.photos ?? {}).map(([id, b64]) => {
    return [id, fromBase64(b64)] as const;
  }));
  const names: string[] = [];
  await d.transaction('rw', d.entities, d.pending, d.blobs, async () => {
    const lib = f.entities.filter((e) => e.kind === 'folder' || e.kind === 'category');
    const existing = new Set((await d.entities.bulkGet(lib.map((e) => e.id))).filter(Boolean).map((e) => e!.id));
    await put(lib.filter((e) => !existing.has(e.id)), d);
    for (const trip of f.entities) {
      if (trip.kind !== 'trip') continue;
      let list: Entity[] = [trip, ...f.entities.filter((e) => 'tripId' in e && e.tripId === trip.id)];
      let ids = new Map(list.map((e) => [e.id, e.id]));
      if (await d.entities.get(trip.id)) ({ entities: list, ids } = cloneTrip([{ ...trip, name: `${trip.name} (importado)` }, ...list.slice(1)]));
      const head = list[0];
      if (head.kind === 'trip' && head.folderId) {
        const folder = await d.entities.get(head.folderId);
        if (!folder || folder.deletedAt) head.folderId = null;
      }
      await put(list, d);
      for (const [from, to] of ids) { const blob = photos.get(from); if (blob) await d.blobs.put({ id: to, blob }); }
      names.push(trip.name);
    }
  });
  return names;
}

function cell(v: string | number | null | undefined): string {
  if (typeof v === 'number') return String(v);
  // Evita que una hoja de cálculo ejecute texto como fórmula.
  const s = (v ?? '').replace(/^([=+\-@\t\r])/, "'$1");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function placesCsv(places: Place[], categories: Map<string, Category>): string {
  const head = ['Nombre', 'Categorías', 'Dirección', 'Ciudad', 'País', 'Latitud', 'Longitud', 'Horarios', 'Precio', 'Minutos de visita', 'Web', 'Visitado', 'Notas', 'Google Maps'];
  const rows = places.map((p) => [
    p.name, p.categoryIds.map((id) => categories.get(id)?.name).filter(Boolean).join('; '), p.address, p.city, p.country, p.lat, p.lng,
    p.openingHours, p.price, p.visitMinutes, p.website, p.visitedAt ? 'Sí' : 'No', p.notes, placeLink(p),
  ]);
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

const at = (p: Point) => `${p.lat},${p.lng}`;
export function placeLink(p: Point & { googlePlaceId?: string }): string {
  return 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query: at(p), ...(p.googlePlaceId && { query_place_id: p.googlePlaceId }) });
}
const GMODE: Record<TravelMode, string> = { car: 'driving', foot: 'walking', bike: 'bicycling', transit: 'transit' };
export const navigateLink = (p: Point, mode: TravelMode = 'car') =>
  'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', destination: at(p), travelmode: GMODE[mode], dir_action: 'navigate' });

export const transitLink = (from: Point, to: Point) =>
  'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: '1', origin: at(from), destination: at(to), travelmode: 'transit' });

/** Google admite 9 paradas intermedias en computadora y 3 en navegadores móviles: los días largos se dividen. */
export function dayLinks(points: Point[], mode: TravelMode, maxWaypoints = 9): string[] {
  const links: string[] = [];
  for (let i = 0; i < points.length - 1; i += maxWaypoints + 1) {
    const part = points.slice(i, i + maxWaypoints + 2);
    const mid = part.slice(1, -1);
    links.push('https://www.google.com/maps/dir/?' + new URLSearchParams({
      api: '1', origin: at(part[0]), destination: at(part[part.length - 1]), travelmode: GMODE[mode],
      ...(mid.length && { waypoints: mid.map(at).join('|') }),
    }));
  }
  return links;
}
