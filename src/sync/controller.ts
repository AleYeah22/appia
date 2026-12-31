import { useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import { GOOGLE_CLIENT_ID } from '../config';
import { create, db, forgetTrip, getMeta, linkId, patch, photosScope, put, setMeta } from '../db/db';
import type { Trip, TripLink } from '../domain/types';
import { parseFile } from '../export/file';
import { currentToken, forgetToken, loadGis, requestToken, revoke } from './googleAuth';
import { DriveClient } from './driveClient';
import { AuthExpired } from './remoteStore';
import { syncOnce } from './engine';
import type { SyncState } from './status';

interface Account { id: string; email: string }
let state: SyncState = {
  configured: !!GOOGLE_CLIENT_ID, account: null, online: navigator.onLine, running: false, hasToken: false, error: null, pending: 0, lastSync: null,
};
const listeners = new Set<() => void>();
const set = (s: Partial<SyncState>) => { state = { ...state, ...s }; listeners.forEach((f) => f()); };
export const useSyncState = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => state);

const client = new DriveClient(currentToken, () => { forgetToken(); set({ hasToken: false }); });
/** Viaje abierto en pantalla, si es compartido: se revisa más seguido. */
async function openShared(): Promise<TripLink | undefined> {
  const id = /^#\/(?:viaje|en-viaje)\/([^/]+)/.exec(location.hash)?.[1];
  const l = id && (await db.entities.get(linkId(decodeURIComponent(id))));
  return l && l.kind === 'link' && !l.deletedAt ? l : undefined;
}
async function checkShared() {
  if (document.visibilityState !== 'visible' || !state.online || state.running || !currentToken()) return;
  const l = await openShared();
  if (!l) return;
  const [trip, photos] = await db.remote.bulkGet([l.sharedId, photosScope(l.sharedId)]);
  if (trip?.lost) return;
  const [a, b] = await Promise.all([client.info(l.fileId), client.info(l.photosId)]);
  if (a?.md5 !== trip?.md5 || (b && b.md5 !== photos?.md5)) void syncNow();
}
let timer: ReturnType<typeof setTimeout> | undefined;
let again = false;

export async function syncNow(): Promise<void> {
  clearTimeout(timer);
  if (state.running) { again = true; return; }
  if (!state.account || !state.online) return;
  if (!currentToken()) { set({ hasToken: false }); return; }
  set({ running: true, error: null });
  try {
    // Una sola pestaña sincroniza a la vez.
    await navigator.locks.request('ad-iter-sync', () => syncOnce(db, client));
    const lastSync = Date.now();
    await setMeta('lastSync', lastSync);
    set({ lastSync });
  } catch (e) {
    if (e instanceof AuthExpired) set({ hasToken: false });
    else if (!navigator.onLine) set({ online: false });
    else set({ error: e instanceof TypeError ? 'No hubo respuesta de Google Drive.' : (e as Error).message });
  } finally {
    set({ running: false, pending: await db.pending.count() });
    if (again) { again = false; schedule(1000); }
  }
}
function schedule(ms: number) { clearTimeout(timer); timer = setTimeout(syncNow, ms); }

/** Debe llamarse desde un toque: el navegador bloquea la ventana de Google en otro caso. */
export async function connect(confirmSwitch: (from: string, to: string) => Promise<boolean>): Promise<void> {
  const prev = await getMeta<Account>('account');
  await requestToken(state.account ?? undefined);
  const user = await client.user();
  if (prev && prev.id !== user.id) {
    if (!(await confirmSwitch(prev.email, user.email))) { forgetToken(); set({ hasToken: false }); return; }
    // En la cuenta nueva no hay nada confirmado todavía.
    await db.remote.clear();
    await db.meta.delete('lastSync');
    set({ lastSync: null });
  }
  await setMeta('account', user);
  await setMeta('connected', true);
  set({ account: user.email || 'Cuenta de Google', hasToken: true, error: null });
  await navigator.storage?.persist?.();
  void syncNow();
}
export async function disconnect() {
  revoke();
  await setMeta('connected', false);
  set({ account: null, hasToken: false, error: null });
}

/* ---------- Viajes compartidos ---------- */
const syncAll = () => navigator.locks.request('ad-iter-sync', () => syncOnce(db, client)) as Promise<void>;
const activeLink = async (tripId: string) => { const l = await db.entities.get(linkId(tripId)); return l?.kind === 'link' && !l.deletedAt ? l : undefined; };
export const inviteUrl = (l: Pick<TripLink, 'fileId' | 'photosId'>) => `${location.origin}${location.pathname}#/unirse/${l.fileId}/${l.photosId}`;

export async function shareTrip(trip: Trip, email: string) {
  let link = await activeLink(trip.id);
  if (!link) {
    await syncAll();
    const file = await db.remote.get(trip.id);
    if (!file) throw new Error('El viaje todavía no se pudo guardar en Drive.');
    const photos = await client.create(`${trip.id.slice(0, 8)} fotos compartidas.json`, { bundle: trip.id }, new Blob(['{"app":"appia","photos":{}}'], { type: 'application/json' }));
    // Si no se puede restringir, la invitación funciona igual.
    await Promise.allSettled([client.lockSharing(file.fileId), client.lockSharing(photos.id)]);
    link = await create('link', { id: linkId(trip.id), sharedId: trip.id, fileId: file.fileId, photosId: photos.id, owner: true, ownerName: '' });
    // Vuelve a subir el viaje, ahora con las categorías que usa.
    await patch('trip', trip.id, {});
    await syncAll();
  }
  await client.invite(link.photosId, email).catch(() => client.invite(link.photosId, email, 'Fotos del viaje en Appia.'));
  await client.invite(link.fileId, email, `Te invito a editar el viaje «${trip.name}» en Appia. Abre este enlace (no el archivo): ${inviteUrl(link)}`);
}
export const tripMembers = async (tripId: string) => { const l = await activeLink(tripId); return l ? (await client.members(l.fileId)).filter((m) => !m.owner) : []; };
export async function removeMember(tripId: string, permissionId: string) {
  const l = await activeLink(tripId);
  if (l) await Promise.all([client.uninvite(l.fileId, permissionId), client.uninvite(l.photosId, permissionId)]);
}
/** Dice a qué archivos de la invitación se puede entrar con la cuenta conectada. */
export async function invitationAccess(fileId: string, photosId: string) {
  const [trip, photos] = await Promise.all([client.info(fileId), client.info(photosId)]);
  return { trip: !!trip, photos: !!photos };
}
export async function joinTrip(fileId: string, photosId: string): Promise<string> {
  const file = await client.info(fileId);
  if (!file) throw new Error('Todavía no hay acceso a este viaje.');
  const trip = parseFile(await client.readText(fileId)).entities.find((e) => e.kind === 'trip');
  if (!trip) throw new Error('Ese archivo no contiene un viaje.');
  if (file.owned) return trip.id;
  await create('link', { id: linkId(trip.id), sharedId: trip.id, fileId, photosId, owner: false, ownerName: file.ownerName });
  await syncAll();
  await setMeta('lastSync', Date.now());
  return trip.id;
}
export async function leaveTrip(tripId: string) {
  const l = await activeLink(tripId);
  if (!l || l.owner) return;
  await navigator.locks.request('ad-iter-sync', async () => {
    await put([{ ...l, deletedAt: Date.now() }]);
    await forgetTrip(tripId);
  });
}

export async function startSync() {
  const [account, connected, lastSync] = await Promise.all([getMeta<Account>('account'), getMeta<boolean>('connected'), getMeta<number>('lastSync')]);
  set({ account: connected && account ? account.email || 'Cuenta de Google' : null, lastSync: lastSync ?? null });
  let before = 0;
  liveQuery(() => db.pending.count()).subscribe((pending) => {
    set({ pending });
    if (pending && pending !== before) void openShared().then((l) => schedule(l ? 1200 : 4000));
    before = pending;
  });
  const preload = () => { if (GOOGLE_CLIENT_ID && navigator.onLine) loadGis().catch(() => {}); };
  preload();
  addEventListener('online', () => { set({ online: true }); preload(); void syncNow(); });
  addEventListener('offline', () => set({ online: false }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void syncNow(); });
  setInterval(() => {
    if (state.hasToken && !currentToken()) set({ hasToken: false });
    if (document.visibilityState === 'visible') void syncNow();
  }, 60000);
  setInterval(() => { checkShared().catch(() => {}); }, 7000);
}
