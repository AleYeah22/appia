import { patch, put, db } from '../../db/db';
import type { Day, Highlight, Leg, RouteNode, RoutePlan } from '../../domain/types';
import { decodePolyline, locate, type Point } from '../../domain/geo';
import { formatDistance, formatDuration } from '../../domain/format';
import { legId, pointKey, type LegNeed } from '../../domain/schedule';
import { Field, IconButton } from '../../ui/kit';
import { DurationField, IconChoice } from '../../ui/fields';
import { Icon } from '../../ui/Icon';
import { MODES, stopName, type TripData } from '../data';
import { LegLine } from './DayBoard';

/** Traslado que llega a una parada (`id` de la parada) o cierra un día (`closing:` + id del día). */
export interface LegRef { id: string; day: Day; need: LegNeed; leg?: Leg; plan?: RoutePlan; pause: number; from: string; to: string }
export function findLeg(data: TripData, id: string): LegRef | undefined {
  for (const day of data.days) {
    const s = data.schedules.get(day.id)!;
    let from = data.placeMap.get(day.startPlaceId ?? '')?.name ?? 'Inicio';
    for (const x of s.stops) {
      if (x.stop.id === id) return x.need && { id, day, need: x.need, leg: x.leg, plan: x.plan, pause: x.pause, from, to: stopName(x.stop, x.place) };
      if (x.place) from = x.place.name;
    }
    if (id === `closing:${day.id}` && s.closing) return { id, day, need: s.closing.need, leg: s.closing.leg, plan: s.closing.plan, pause: s.closing.pause, from, to: s.closing.place.name };
  }
}
export const legPoints = (need: LegNeed, leg?: Leg): Point[] => (leg?.polyline ? decodePolyline(leg.polyline) : [need.from, ...need.via, need.to]);
const planOf = (r: LegRef): RoutePlan => r.plan ?? { from: pointKey(r.need.from), nodes: [], highlights: [] };

export async function savePlan(r: LegRef, x: Partial<RoutePlan>) {
  const plan = { ...planOf(r), ...x };
  const next = plan.nodes.length || plan.highlights.length ? plan : undefined;
  if (r.id.startsWith('closing:')) await patch('day', r.day.id, { closing: next }); else await patch('stop', r.id, { route: next });
  // Descarta el trazado que se reemplaza; el automático se conserva por si se vuelve a él.
  if (r.need.via.length && legId(r.day.tripId, r.need.mode, r.need.from, r.need.to, plan.nodes) !== r.need.id) {
    const old = await db.entities.get(r.need.id);
    if (old?.kind === 'leg') await put([{ ...old, polyline: '', deletedAt: Date.now() }]);
  }
}
export type Tool = { type: 'via' | 'view' } | { type: 'highlight'; a?: Point } | null;

/** Aplica un toque en el mapa con la herramienta activa. Devuelve la herramienta que queda activa. */
export async function applyTool(r: LegRef, tool: NonNullable<Tool>, p: Point): Promise<Tool> {
  const line = legPoints(r.need, r.leg), plan = planOf(r), hit = locate(line, p);
  if (tool.type === 'highlight') {
    if (!tool.a) return { type: 'highlight', a: hit.point };
    const h: Highlight = { id: crypto.randomUUID(), name: '', a: tool.a, b: hit.point, view: false, minutes: 0 };
    await savePlan(r, { highlights: [...plan.highlights, h] });
    return null;
  }
  // Cerca de la ruta se ajusta a ella; lejos, es un desvío elegido.
  const at = hit.meters < (tool.type === 'view' ? 1000 : 150) ? hit.point : p;
  const node: RouteNode = { id: crypto.randomUUID(), ...at, type: tool.type, name: '', minutes: tool.type === 'view' ? 10 : 0 };
  const index = plan.nodes.filter((n) => locate(line, n).pos <= hit.pos).length;
  await savePlan(r, { nodes: plan.nodes.toSpliced(index, 0, node) });
  return tool.type === 'via' ? tool : null;
}
export function dragNode(r: LegRef, marker: string, p: Point) {
  const plan = planOf(r), [kind, id, end] = marker.split('|');
  if (kind === 'node') return savePlan(r, { nodes: plan.nodes.map((n) => (n.id === id ? { ...n, ...p } : n)) });
  const at = locate(legPoints(r.need, r.leg), p).point;
  return savePlan(r, { highlights: plan.highlights.map((h) => (h.id === id ? { ...h, [end]: at } : h)) });
}

export function RouteEditor({ r, tool, onTool }: { r: LegRef; tool: Tool; onTool: (t: Tool) => void }) {
  const plan = planOf(r);
  const node = (id: string, x: Partial<RouteNode>) => void savePlan(r, { nodes: plan.nodes.map((n) => (n.id === id ? { ...n, ...x } : n)) });
  const mark = (id: string, x: Partial<Highlight>) => void savePlan(r, { highlights: plan.highlights.map((h) => (h.id === id ? { ...h, ...x } : h)) });
  const button = (type: 'via' | 'view' | 'highlight', icon: string, label: string) => (
    <button type="button" className={`btn ${tool?.type === type ? 'on' : ''}`} aria-pressed={tool?.type === type} onClick={() => onTool(tool?.type === type ? null : { type })}><Icon name={icon} /> {label}</button>);
  return (
    <div className="card-body">
      <div><strong>{r.from}</strong> <span className="muted">hasta</span> <strong>{r.to}</strong></div>
      <LegLine tripId={r.day.tripId} need={r.need} leg={r.leg} pause={r.pause} />
      {r.leg && r.pause > 0 && <p className="muted">Total con paradas: {formatDuration(r.leg.seconds / 60 + r.pause)}</p>}
      {!r.id.startsWith('closing:') && <IconChoice label="Cómo llego" value={r.need.mode} options={MODES} onChange={(mode) => { onTool(null); void patch('stop', r.id, { mode }); }} />}
      {r.need.mode === 'transit' ? <p className="hint">El recorrido lo definen las líneas disponibles, por eso no se modifica en el mapa. Confirma los horarios con el operador antes de viajar.</p> : <div className="field"><span className="label">Modificar la ruta en el mapa</span>
        <div className="stack tight">{button('via', 'route', 'Punto de paso')}{button('view', 'camera', 'Vista para fotos')}{button('highlight', 'star', 'Destacar un tramo')}</div></div>}
      {tool && <p className="note" role="status">{tool.type === 'via' ? 'Toca el mapa por donde quieres pasar. Puedes agregar varios.' : tool.type === 'view' ? 'Toca la ruta donde se podría parar.' : tool.type === 'highlight' && tool.a ? 'Ahora toca donde termina el tramo.' : 'Toca donde empieza el tramo.'}</p>}

      {!!plan.nodes.length && <section className="stack tight"><h3>Puntos de la ruta</h3>{plan.nodes.map((n, i) => (
        <div key={n.id} className="node"><div className="row"><Icon name={n.type === 'view' ? 'camera' : 'route'} /><strong>{i + 1}. {n.type === 'view' ? 'Vista' : 'Punto de paso'}</strong><span className="spacer" />
          <IconButton icon="trash" danger label={`Quitar punto ${i + 1}`} onClick={() => void savePlan(r, { nodes: plan.nodes.filter((x) => x.id !== n.id) })} /></div>
          <Field hideLabel label={`Nombre del punto ${i + 1}`} placeholder="Nombre (opcional)" value={n.name} onSave={(name) => node(n.id, { name })} />
          {n.type === 'view' && <DurationField label="Tiempo de parada" value={n.minutes || null} onSave={(m) => node(n.id, { minutes: m ?? 0 })} />}</div>))}
        <p className="hint">Arrastra los puntos en el mapa para ajustarlos.</p></section>}

      {!!plan.highlights.length && <section className="stack tight"><h3>Tramos destacados</h3>{plan.highlights.map((h, i) => (
        <div key={h.id} className="node"><div className="row"><Icon name="star" /><strong>Tramo {i + 1}</strong><span className="spacer" />
          <IconButton icon="trash" danger label={`Quitar tramo ${i + 1}`} onClick={() => void savePlan(r, { highlights: plan.highlights.filter((x) => x.id !== h.id) })} /></div>
          <Field hideLabel label={`Nombre del tramo ${i + 1}`} placeholder="Nombre (opcional)" value={h.name} onSave={(name) => mark(h.id, { name })} />
          <label className="check"><input type="checkbox" checked={h.view} onChange={(e) => mark(h.id, { view: e.target.checked, minutes: e.target.checked ? h.minutes || 10 : 0 })} /> Vista: parar a sacar fotos</label>
          {h.view && <DurationField label="Tiempo de parada" value={h.minutes || null} onSave={(m) => mark(h.id, { minutes: m ?? 0 })} />}</div>))}</section>}
      {!!plan.nodes.length && <button type="button" className="btn" onClick={() => void savePlan(r, { nodes: [] })}><Icon name="undo" /> Volver a la ruta automática</button>}
      {r.leg?.source === 'manual' && <p className="hint">La distancia y el tiempo se ingresaron a mano {r.leg.meters > 0 && ` (${formatDistance(r.leg.meters)})`}.</p>}
      {r.need.mode !== 'transit' && <p className="hint">El tiempo de cada vista empieza en 10 minutos; ajústalo a tu gusto.</p>}
    </div>
  );
}
