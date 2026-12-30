import { useState } from 'react';
import type { Point } from '../../domain/geo';
import { formatDistance } from '../../domain/format';
import { nearby, type Nearby as Item, type NearbyKind } from '../../services/open';
import { Icon } from '../../ui/Icon';
import type { Draft } from './AddPlace';

const KINDS: [NearbyKind, string, string][] = [['food', 'Comer', 'lunch'], ['lodging', 'Dormir', 'bed'], ['attraction', 'Visitar', 'monument']];
export function Nearby({ point, onPick }: { point: Point; onPick: (d: Draft) => void }) {
  const [radius, setRadius] = useState(1000);
  const [s, set] = useState<{ kind: NearbyKind; list?: Item[]; error?: string } | null>(null);
  const run = async (kind: NearbyKind, r = radius) => {
    set({ kind });
    try { const list = await nearby(point, kind, r); set({ kind, list }); } catch (e) { set({ kind, error: (e as Error).message }); }
  };
  return (
    <div className="stack">
      <div className="row">
        {KINDS.map(([k, l, i]) => <button type="button" key={k} className={`btn ${s?.kind === k ? 'on' : ''}`} onClick={() => void run(k)}><Icon name={i} /> {l}</button>)}
        <select aria-label="Radio de búsqueda" value={radius} onChange={(e) => { const r = +e.target.value; setRadius(r); if (s) void run(s.kind, r); }}>{[500, 1000, 3000, 10000].map((r) => <option key={r} value={r}>a {formatDistance(r)}</option>)}</select>
      </div>
      {s && !s.list && !s.error && <p className="muted">Buscando en OpenStreetMap…</p>}
      {s?.error && <p className="error-text">{s.error}</p>}
      {s?.list && !s.list.length && <p className="muted">OpenStreetMap no tiene lugares de este tipo en ese radio. Puede haberlos igualmente.</p>}
      {!!s?.list?.length && <>
        <ul className="list">{s.list.map((x) => (
          <li key={x.osmId}><button type="button" className="list-row" onClick={() => onPick(x)}><span><strong>{x.name}</strong><small>{[x.address, x.tags.cuisine?.replace(/[_;]/g, ' '), x.tags.opening_hours].filter(Boolean).join(' · ') || 'Sin más datos'}</small></span><span className="muted nowrap">{formatDistance(x.meters)}</span></button></li>))}</ul>
        <p className="hint">Distancias en línea recta. Datos de OpenStreetMap.</p>
      </>}
    </div>
  );
}
