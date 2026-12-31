import { LIBRARY_KINDS, scopeOf, type Entity } from '../domain/types';
import { uid, type AdIterDB } from '../db/db';

/** >0 si `a` es más nueva que `b`. */
export const compare = (a: Entity, b: Entity) => a.updatedAt - b.updatedAt || (a.by < b.by ? -1 : a.by > b.by ? 1 : 0);

const content = (e: Entity) => {
  const { updatedAt: _u, by: _b, ...rest } = e;
  return JSON.stringify(Object.entries(rest).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)));
};

/**
 * Aplica lo remoto sobre lo local. Gana la versión más reciente de cada entidad; si ambas partes
 * la cambiaron desde la última sincronización, la perdedora queda en Conflictos.
 * Devuelve true si lo local contiene algo que el archivo remoto no tiene.
 */
export async function mergeRemote(d: AdIterDB, scope: string, remote: Entity[]): Promise<boolean> {
  return d.transaction('rw', d.entities, d.pending, d.conflicts, async () => {
    const seen = new Set<string>();
    let ahead = false;
    for (const r of remote) {
      if (scopeOf(r) !== scope) continue;
      seen.add(r.id);
      const l = await d.entities.get(r.id);
      if (!l) { await d.entities.put(r); continue; }
      const order = compare(l, r);
      const pend = await d.pending.get(r.id);
      if (order !== 0 && pend && r.updatedAt > pend.base && l.kind !== 'leg' && content(l) !== content(r)) {
        await d.conflicts.put({ id: uid(), entityId: r.id, at: Date.now(), kept: order > 0 ? l : r, lost: order > 0 ? r : l });
      }
      if (order > 0) {
        ahead = true;
        // Lo remoto ya se tuvo en cuenta: evita anotar el mismo conflicto en cada intento.
        if (pend) await d.pending.put({ ...pend, base: Math.max(pend.base, r.updatedAt) });
      } else {
        if (order < 0) await d.entities.put(r);
        if (pend) await d.pending.delete(r.id);
      }
    }
    if (!ahead) {
      const local = scope === 'library'
        ? await d.entities.where('kind').anyOf(LIBRARY_KINDS).primaryKeys()
        : [...(await d.entities.where('tripId').equals(scope).primaryKeys()), ...((await d.entities.get(scope)) ? [scope] : [])];
      ahead = local.some((id) => !seen.has(id));
    }
    return ahead;
  });
}
