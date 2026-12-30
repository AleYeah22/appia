import { LIBRARY, type Entity } from '../domain/types';
import { scopeEntities, type AdIterDB } from '../db/db';
import { makeFile, parseFile } from '../export/file';
import { fileName } from '../export/exports';
import { mergeRemote } from './merge';
import type { RemoteItem, RemoteStore } from './remoteStore';

async function push(d: AdIterDB, store: RemoteStore, scope: string, target: RemoteItem | undefined) {
  const entities = await scopeEntities(scope, d);
  const trip = entities.find((e) => e.id === scope);
  const name = scope === LIBRARY ? 'biblioteca.json' : `${fileName(trip?.kind === 'trip' ? trip.name : 'viaje')} (${scope.slice(0, 8)}).json`;
  const body = new Blob([JSON.stringify(makeFile(entities))], { type: 'application/json' });
  const saved = target ? await store.update(target.id, name, body) : await store.create(name, { scope }, body);
  await d.transaction('rw', d.entities, d.pending, d.remote, async () => {
    await d.remote.put({ scope, fileId: saved.id, md5: saved.md5 });
    // Lo editado mientras se subía conserva su marca de pendiente.
    for (const e of entities) {
      const now = await d.entities.get(e.id);
      const p = await d.pending.get(e.id);
      if (!p) continue;
      if (now?.updatedAt === e.updatedAt) await d.pending.delete(e.id);
      else await d.pending.put({ ...p, base: e.updatedAt });
    }
  });
}

async function syncScope(d: AdIterDB, store: RemoteStore, scope: string, files: RemoteItem[]) {
  // Dos dispositivos pueden haber creado el mismo archivo a la vez: se combinan en el más antiguo.
  const [main, ...extra] = [...files].sort((a, b) => (a.createdTime < b.createdTime ? -1 : a.createdTime > b.createdTime ? 1 : a.id < b.id ? -1 : 1));
  if (!main) return push(d, store, scope, undefined);
  let md5 = main.md5;
  for (let attempt = 0; attempt < 5; attempt++) {
    const known = await d.remote.get(scope);
    const pending = await d.pending.where('scope').equals(scope).count();
    let ahead = pending > 0;
    if (!known || known.fileId !== main.id || known.md5 !== md5) {
      ahead = await mergeRemote(d, scope, parseFile(await store.readText(main.id)).entities);
      await d.remote.put({ scope, fileId: main.id, md5 });
    }
    for (const x of extra) if (await mergeRemote(d, scope, parseFile(await store.readText(x.id)).entities)) ahead = true;
    if (!ahead && !extra.length) return;
    const now = await store.md5(main.id);
    if (now !== md5) { md5 = now; continue; }
    await push(d, store, scope, main);
    for (const x of extra) await store.trash(x.id);
    return;
  }
  throw new Error('Otro dispositivo está guardando cambios al mismo tiempo. Se volverá a intentar.');
}

async function syncPhotos(d: AdIterDB, store: RemoteStore, files: RemoteItem[]) {
  const remote = new Map(files.map((f) => [f.photoId!, f]));
  const photos = (await d.entities.where('kind').equals('photo').toArray()) as Extract<Entity, { kind: 'photo' }>[];
  for (const p of photos) {
    const f = remote.get(p.id);
    if (p.deletedAt) { if (f) await store.trash(f.id); continue; }
    const local = await d.blobs.get(p.id);
    if (local && !f) await store.create(`${fileName(p.name)}-${p.id.slice(0, 8)}.jpg`, { photoId: p.id }, local.blob);
    else if (!local && f) await d.blobs.put({ id: p.id, blob: await store.readBlob(f.id) });
  }
}

/** Una pasada completa. Si termina sin error, lo local y lo remoto coincidían al comprobarlos. */
export async function syncOnce(d: AdIterDB, store: RemoteStore): Promise<void> {
  const files = await store.list();
  const byScope = new Map<string, RemoteItem[]>([[LIBRARY, []]]);
  for (const id of await d.entities.where('kind').equals('trip').primaryKeys()) byScope.set(id, []);
  for (const f of files) if (f.scope) byScope.set(f.scope, [...(byScope.get(f.scope) ?? []), f]);
  const errors: unknown[] = [];
  for (const [scope, list] of byScope) {
    // Un archivo dañado no debe impedir que se guarden los demás viajes.
    try { await syncScope(d, store, scope, list); } catch (e) {
      if (e instanceof Error && e.name !== 'Error' && !(e instanceof SyntaxError)) throw e;
      errors.push(e);
    }
  }
  await syncPhotos(d, store, files.filter((f) => f.photoId));
  if (errors.length) throw errors[0];
}
