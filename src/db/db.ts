import Dexie, { type Table } from 'dexie';
import { generateKeyBetween } from 'fractional-indexing';
import { LIBRARY, LIBRARY_KINDS, scopeOf, type Entity, type EntityOf, type Kind } from '../domain/types';
import { DEFAULT_CATEGORIES } from '../domain/categories';

/** Cambio local aún no confirmado en Drive. `base` es la versión de la que partió. */
export interface Pending { id: string; scope: string; base: number }
export interface Conflict { id: string; entityId: string; at: number; kept: Entity; lost: Entity }
export interface RemoteFile {
  scope: string; fileId: string; md5: string;
  /** El dueño dejó de compartir el viaje. */
  lost?: boolean;
  /** Fotos que contiene el archivo de fotos compartidas. */
  ids?: string[];
}
export const linkId = (tripId: string) => `link|${tripId}`;
export const photosScope = (tripId: string) => `fotos|${tripId}`;

/** Convierte un lugar del formato anterior sin perder texto. */
export function mergeHistory(e: object) {
  const o = e as { kind?: string; description?: string; history?: string; sources?: Record<string, unknown> };
  if (o.kind !== 'place' || o.history === undefined) return;
  o.description = [o.description, o.history].filter(Boolean).join('\n\n');
  if (o.sources?.history) { o.sources.description ??= o.sources.history; delete o.sources.history; }
  delete o.history;
}

export class AdIterDB extends Dexie {
  entities!: Table<Entity, string>;
  pending!: Table<Pending, string>;
  conflicts!: Table<Conflict, string>;
  remote!: Table<RemoteFile, string>;
  blobs!: Table<{ id: string; blob: Blob }, string>;
  meta!: Table<{ key: string; value: unknown }, string>;
  constructor(name = 'ad-iter') {
    super(name);
    this.version(1).stores({
      entities: 'id, kind, tripId', pending: 'id, scope', conflicts: 'id, at', remote: 'scope', blobs: 'id', meta: 'key',
    });
    // La historia pasó a formar parte de la descripción.
    this.version(2).stores({}).upgrade((tx) => tx.table('entities').toCollection().modify((e) => { mergeHistory(e); }));
    // Los registros son datos compartidos entre dispositivos: se siembran sin marcarlos como pendientes.
    this.on('populate', (tx) => { tx.table('entities').bulkAdd(DEFAULT_CATEGORIES); });
  }
}
export const db = new AdIterDB();

export const uid = () => crypto.randomUUID();
export const deviceId = (() => {
  let id = globalThis.localStorage?.getItem('ad-iter-device');
  if (!id) { id = uid().slice(0, 8); globalThis.localStorage?.setItem('ad-iter-device', id); }
  return id;
})();

export async function getMeta<T>(key: string, d: AdIterDB = db): Promise<T | undefined> {
  return (await d.meta.get(key))?.value as T | undefined;
}
export const setMeta = (key: string, value: unknown, d: AdIterDB = db) => d.meta.put({ key, value });

type Data<K extends Kind> = Omit<EntityOf<K>, 'id' | 'kind' | 'updatedAt' | 'by'> & { id?: string };

/** Única vía de escritura: guarda la entidad y anota el cambio en la misma transacción. */
export async function put(list: Entity[], d: AdIterDB = db): Promise<void> {
  await d.transaction('rw', d.entities, d.pending, async () => {
    for (const e of list) {
      const prev = await d.entities.get(e.id);
      const next = { ...e, updatedAt: Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1), by: deviceId };
      await d.entities.put(next);
      if (!(await d.pending.get(e.id))) await d.pending.add({ id: e.id, scope: scopeOf(e), base: prev?.updatedAt ?? 0 });
    }
  });
}
export async function create<K extends Kind>(kind: K, data: Data<K>, d: AdIterDB = db): Promise<EntityOf<K>> {
  const e = { ...data, id: data.id ?? uid(), kind, updatedAt: 0, by: deviceId } as unknown as EntityOf<K>;
  await put([e], d);
  return e;
}
export async function patch<K extends Kind>(_kind: K, id: string, changes: Partial<EntityOf<K>>, d: AdIterDB = db): Promise<void> {
  await d.transaction('rw', d.entities, d.pending, async () => {
    const e = await d.entities.get(id);
    if (e) await put([{ ...e, ...changes } as Entity], d);
  });
}
export async function remove(ids: string[], d: AdIterDB = db): Promise<string[]> {
  return d.transaction('rw', d.entities, d.pending, async () => {
    const found = (await d.entities.bulkGet(ids)).filter((e): e is Entity => !!e && !e.deletedAt);
    await put(found.map((e) => ({ ...e, deletedAt: Date.now() })), d);
    return found.map((e) => e.id);
  });
}
export async function restore(ids: string[], d: AdIterDB = db): Promise<void> {
  const found = (await d.entities.bulkGet(ids)).filter((e): e is Entity => !!e);
  await put(found.map(({ deletedAt: _, ...e }) => e as Entity), d);
}
export const inTrip = (tripId: string, d: AdIterDB = db) => d.entities.where('tripId').equals(tripId).filter((e) => !e.deletedAt).toArray();

/** Borra lugares, días o itinerarios junto con lo que depende de ellos. Devuelve los ids para poder deshacer. */
export async function removeCascade(tripId: string, id: string, d: AdIterDB = db): Promise<string[]> {
  const all = await inTrip(tripId, d);
  const ids = new Set([id]);
  for (const e of all) if (e.kind === 'day' && e.itineraryId === id) ids.add(e.id);
  for (const e of all) {
    if (e.kind === 'stop' && (ids.has(e.dayId) || (e.placeId && ids.has(e.placeId)))) ids.add(e.id);
    if (e.kind === 'photo' && ids.has(e.placeId)) ids.add(e.id);
  }
  return remove([...ids], d);
}

const byOrder = (a: { order: string; id: string }, b: { order: string; id: string }) =>
  a.order < b.order ? -1 : a.order > b.order ? 1 : a.id < b.id ? -1 : 1;
export const sorted = <T extends { order: string; id: string }>(list: T[]) => [...list].sort(byOrder);

/** Posición para insertar en `index`, tolerando claves repetidas por ediciones simultáneas. */
export function orderAt(list: { order: string }[], index: number): string {
  const before = list[index - 1]?.order ?? null;
  const after = list.slice(index).find((x) => before === null || x.order > before)?.order ?? null;
  return generateKeyBetween(before, after);
}
export const orderEnd = (list: { order: string }[]) =>
  generateKeyBetween(list.reduce<string | null>((m, x) => (m === null || x.order > m ? x.order : m), null), null);

/** Quita un viaje ajeno de este dispositivo. No es un borrado: a los demás no les afecta. */
export async function forgetTrip(tripId: string, d: AdIterDB = db) {
  await d.transaction('rw', d.entities, d.pending, d.blobs, d.remote, async () => {
    const list = await d.entities.where('tripId').equals(tripId).toArray();
    await d.blobs.bulkDelete(list.filter((e) => e.kind === 'photo').map((e) => e.id));
    await d.entities.bulkDelete([tripId, ...list.map((e) => e.id)]);
    await d.pending.where('scope').equals(tripId).delete();
    await d.remote.bulkDelete([tripId, photosScope(tripId)]);
  });
}

/** Copia entidades de un viaje con ids nuevos y referencias internas actualizadas. */
export function cloneTrip(entities: Entity[]): { entities: Entity[]; ids: Map<string, string> } {
  const ids = new Map<string, string>();
  for (const e of entities) if (e.kind !== 'leg' && e.kind !== 'category' && e.kind !== 'folder') ids.set(e.id, uid());
  const out = entities.filter((e) => ids.has(e.id) || e.kind === 'leg').map((e) => {
    const copy: Record<string, unknown> = { ...e };
    for (const [k, v] of Object.entries(copy)) if (typeof v === 'string' && (k === 'id' || k.endsWith('Id')) && ids.has(v)) copy[k] = ids.get(v);
    if (e.kind === 'leg') {
      copy.id = e.id.split('|').with(1, copy.tripId as string).join('|');
    }
    return copy as unknown as Entity;
  });
  return { entities: out, ids };
}

export async function duplicateTrip(tripId: string, d: AdIterDB = db): Promise<string> {
  const trip = await d.entities.get(tripId);
  if (trip?.kind !== 'trip') throw new Error('El viaje no existe');
  const source = (await inTrip(tripId, d)).filter((e) => e.kind !== 'expense');
  const { entities, ids } = cloneTrip([{ ...trip, name: `${trip.name} (copia)` }, ...source]);
  for (const e of entities) if (e.kind === 'place' || e.kind === 'stop') delete e.visitedAt;
  await d.transaction('rw', d.entities, d.pending, d.blobs, async () => {
    await put(entities, d);
    for (const e of source) if (e.kind === 'photo') {
      const b = await d.blobs.get(e.id);
      if (b) await d.blobs.put({ id: ids.get(e.id)!, blob: b.blob });
    }
  });
  return ids.get(tripId)!;
}

export async function scopeEntities(scope: string, d: AdIterDB = db): Promise<Entity[]> {
  if (scope === LIBRARY) return d.entities.where('kind').anyOf(LIBRARY_KINDS).toArray();
  const trip = await d.entities.get(scope);
  const rest = await d.entities.where('tripId').equals(scope).toArray();
  return trip ? [trip, ...rest] : rest;
}
