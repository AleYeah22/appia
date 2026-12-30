import { useSyncExternalStore } from 'react';
import { liveQuery } from 'dexie';
import { GOOGLE_CLIENT_ID } from '../config';
import { db, getMeta, setMeta } from '../db/db';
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

export async function startSync() {
  const [account, connected, lastSync] = await Promise.all([getMeta<Account>('account'), getMeta<boolean>('connected'), getMeta<number>('lastSync')]);
  set({ account: connected && account ? account.email || 'Cuenta de Google' : null, lastSync: lastSync ?? null });
  let before = 0;
  liveQuery(() => db.pending.count()).subscribe((pending) => {
    set({ pending });
    if (pending && pending !== before) schedule(4000);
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
}
