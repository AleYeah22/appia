import { ago } from '../domain/format';

export interface SyncState {
  configured: boolean; account: string | null; online: boolean; running: boolean; hasToken: boolean;
  error: string | null; pending: number; lastSync: number | null;
}
export type SyncKind = 'local' | 'offline' | 'running' | 'expired' | 'error' | 'pending' | 'synced';

const changes = (n: number) => (n === 1 ? '1 cambio sin subir' : `${n} cambios sin subir`);

/** «Sincronizado» solo aparece tras una pasada confirmada y sin cambios pendientes. */
export function describeSync(s: SyncState, now = Date.now()): { kind: SyncKind; title: string; detail: string } {
  const last = s.lastSync ? `última vez ${ago(s.lastSync, now)}` : 'aún no se ha sincronizado';
  const tail = s.pending ? `${changes(s.pending)} · ${last}` : last;
  if (!s.account) return { kind: 'local', title: 'Solo en este dispositivo', detail: s.configured ? 'Conecta Google Drive para sincronizar' : 'Drive todavía no está configurado' };
  if (!s.online) return { kind: 'offline', title: 'Sin conexión', detail: `guardado en este dispositivo · ${tail}` };
  if (s.running) return { kind: 'running', title: 'Sincronizando…', detail: last };
  if (!s.hasToken) return { kind: 'expired', title: 'Reconectar con Google', detail: tail };
  if (s.error) return { kind: 'error', title: 'No se pudo sincronizar', detail: s.error };
  if (s.pending || !s.lastSync) return { kind: 'pending', title: s.pending ? changes(s.pending) : 'Sin sincronizar', detail: last };
  return { kind: 'synced', title: `Sincronizado ${ago(s.lastSync, now)}`, detail: '' };
}
