import { LIBRARY, type Category, type Entity, type TripLink } from '../domain/types';
import { forgetTrip, photosScope, put, scopeEntities, type AdIterDB } from '../db/db';
import { makeFile, parseFile } from '../export/file';
import { fileName, fromBase64, toBase64 } from '../export/exports';
import { shrink } from './shrink';
import { mergeRemote } from './merge';
import { AuthExpired, type RemoteItem, type RemoteStore } from './remoteStore';

/** Categorías que usa un viaje compartido, para que los demás las vean igual. */
async function usedCategories(d: AdIterDB, entities: Entity[]): Promise<Category[]> {
  const ids = [...new Set(entities.flatMap((e) => (e.kind === 'place' ? e.categoryIds : [])))];
  return (await d.entities.bulkGet(ids)).filter((e): e is Category => e?.kind === 'category' && !e.deletedAt);
}

async function push(d: AdIterDB, store: RemoteStore, scope: string, target: RemoteItem | undefined, link?: TripLink) {
  const entities = await scopeEntities(scope, d);
  const trip = entities.find((e) => e.id === scope);
  const name = scope === LIBRARY ? 'biblioteca.json' : `${fileName(trip?.kind === 'trip' ? trip.name : 'viaje')} (${scope.slice(0, 8)}).json`;
  const body = new Blob([JSON.stringify(makeFile(link ? [...entities, ...(await usedCategories(d, entities))] : entities))], { type: 'application/json' });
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

async function syncScope(d: AdIterDB, store: RemoteStore, scope: string, files: RemoteItem[], link?: TripLink) {
  // Dos dispositivos pueden haber creado el mismo archivo a la vez: se combinan en el más antiguo.
  const [main, ...extra] = [...files].sort((a, b) => (a.id === link?.fileId ? -1 : b.id === link?.fileId ? 1 : a.createdTime < b.createdTime ? -1 : a.createdTime > b.createdTime ? 1 : a.id < b.id ? -1 : 1));
  if (!main) return push(d, store, scope, undefined, link);
  let md5 = main.md5;
  for (let attempt = 0; attempt < 5; attempt++) {
    const known = await d.remote.get(scope);
    const pending = await d.pending.where('scope').equals(scope).count();
    let ahead = pending > 0;
    if (!known || known.fileId !== main.id || known.md5 !== md5) {
      const remote = parseFile(await store.readText(main.id)).entities;
      ahead = await mergeRemote(d, scope, remote);
      if (link) {
        const cats = remote.filter((e) => e.kind === 'category'), have = await d.entities.bulkGet(cats.map((c) => c.id));
        await put(cats.filter((_, i) => !have[i]), d);
      }
      await d.remote.put({ scope, fileId: main.id, md5 });
    }
    for (const x of extra) if (await mergeRemote(d, scope, parseFile(await store.readText(x.id)).entities)) ahead = true;
    if (!ahead && !extra.length) return;
    const now = await store.md5(main.id);
    if (now !== md5) { md5 = now; continue; }
    await push(d, store, scope, main, link);
    for (const x of extra) await store.trash(x.id);
    return;
  }
  throw new Error('Otro dispositivo está guardando cambios al mismo tiempo. Se volverá a intentar.');
}

/** Las fotos de un viaje compartido viajan juntas en un archivo: así cada invitado autoriza solo dos. */
async function syncBundle(d: AdIterDB, store: RemoteStore, link: TripLink) {
  const file = await store.info(link.photosId);
  if (!file) return;
  const scope = photosScope(link.sharedId), row = await d.remote.get(scope);
  const photos = (await d.entities.where('tripId').equals(link.sharedId).toArray()).filter((e) => e.kind === 'photo');
  const dead = new Set(photos.filter((p) => p.deletedAt).map((p) => p.id));
  let ids = row?.ids ?? [];
  if (row?.md5 !== file.md5 || row.fileId !== file.id) {
    const all = (JSON.parse(await store.readText(file.id)) as { photos?: Record<string, string> }).photos ?? {};
    ids = Object.keys(all);
    for (const id of ids) if (!dead.has(id) && !(await d.blobs.get(id))) await d.blobs.put({ id, blob: fromBase64(all[id]) });
    await d.remote.put({ scope, fileId: file.id, md5: file.md5, ids });
  }
  const wanted = new Set([...ids, ...photos.map((p) => p.id)].filter((id) => !dead.has(id)));
  const out: Record<string, string> = {};
  if (!ids.some((id) => dead.has(id)) && (await d.blobs.where('id').anyOf([...wanted].filter((id) => !ids.includes(id))).count()) === 0) return;
  for (const id of wanted) { const b = await d.blobs.get(id); if (b) out[id] = await toBase64(await shrink(b.blob)); }
  // Si alguien subió fotos entretanto, se combina en la próxima pasada.
  if ((await store.md5(file.id)) !== file.md5) return;
  const saved = await store.update(file.id, `${link.sharedId.slice(0, 8)} fotos compartidas.json`, new Blob([JSON.stringify({ app: 'appia', photos: out })], { type: 'application/json' }));
  await d.remote.put({ scope, fileId: saved.id, md5: saved.md5, ids: Object.keys(out) });
}

async function syncPhotos(d: AdIterDB, store: RemoteStore, files: RemoteItem[], foreign: Set<string>) {
  const remote = new Map(files.map((f) => [f.photoId!, f]));
  const photos = (await d.entities.where('kind').equals('photo').toArray()) as Extract<Entity, { kind: 'photo' }>[];
  for (const p of photos) {
    if (foreign.has(p.tripId)) continue;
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
  const errors: unknown[] = [];
  // Un archivo dañado no debe impedir que se guarden los demás viajes.
  const guard = async (job: () => Promise<unknown>) => {
    try { await job(); } catch (e) {
      if (e instanceof AuthExpired || e instanceof TypeError || (e instanceof Error && e.name === 'AbortError')) throw e;
      errors.push(e);
    }
  };
  // Primero la biblioteca: dice qué viajes compartidos hay.
  await guard(() => syncScope(d, store, LIBRARY, files.filter((f) => f.scope === LIBRARY)));
  const links = (await d.entities.where('kind').equals('link').toArray()) as TripLink[];
  // Se salió del viaje desde otro dispositivo. Solo se quita si lo local es la copia compartida, no una propia.
  for (const l of links) if (l.deletedAt && !l.owner && (await d.remote.get(l.sharedId))?.fileId === l.fileId) await forgetTrip(l.sharedId, d);
  const live = new Map(links.filter((l) => !l.deletedAt).map((l) => [l.sharedId, l]));

  const byScope = new Map<string, RemoteItem[]>();
  for (const id of [...(await d.entities.where('kind').equals('trip').primaryKeys()), ...live.keys()]) byScope.set(id, []);
  for (const f of files) if (f.scope && f.scope !== LIBRARY) byScope.set(f.scope, [...(byScope.get(f.scope) ?? []), f]);
  for (const [scope, list] of byScope) await guard(async () => {
    let link = live.get(scope);
    if (link && !link.owner) {
      const file = await store.info(link.fileId);
      if (!file) { await d.remote.put({ scope, fileId: link.fileId, md5: '', lost: true }); return; }
      await syncScope(d, store, scope, [file], link);
    } else {
      // El dueño borró el archivo en Drive: el viaje se vuelve a subir, ya sin compartir.
      if (link && !list.some((f) => f.id === link!.fileId)) { await put([{ ...link, deletedAt: Date.now() }], d); link = undefined; }
      await syncScope(d, store, scope, list, link);
    }
    if (link) await syncBundle(d, store, link);
  });
  await syncPhotos(d, store, files.filter((f) => f.photoId), new Set([...live.values()].filter((l) => !l.owner).map((l) => l.sharedId)));
  if (errors.length) throw errors[0];
}
