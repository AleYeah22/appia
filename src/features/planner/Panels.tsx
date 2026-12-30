import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { create, db, sorted, orderEnd, patch, remove, restore } from '../../db/db';
import type { Category, CategoryGroup, Day, Folder, Place, Trip } from '../../domain/types';
import { formatDate, formatDistance, formatDuration, norm } from '../../domain/format';
import { dayTotals, placeStats, sumTotals } from '../../domain/stats';
import { Empty, Field, IconButton, Select, toast } from '../../ui/kit';
import { CATEGORY_ICONS, Icon } from '../../ui/Icon';
import { go } from '../../ui/router';
import { NewTrip } from '../trips/Home';
import { useCategories, type TripData } from '../data';

export function TripsPanel({ current }: { current: string }) {
  const q = useLiveQuery(async () => (await db.entities.where('kind').anyOf('trip', 'folder').toArray()).filter((e) => !e.deletedAt), []);
  const [adding, setAdding] = useState(false);
  if (!q) return null;
  const folders = sorted(q.filter((e): e is Folder => e.kind === 'folder'));
  const trips = q.filter((e): e is Trip => e.kind === 'trip' && (!e.archived || e.id === current)).sort((a, b) => ((a.startDate || '9') < (b.startDate || '9') ? -1 : 1));
  const known = new Set(folders.map((f) => f.id));
  const rows = (list: Trip[]) => <ul className="list">{list.map((t) => <li key={t.id}><button type="button" className={`list-row ${t.id === current ? 'selected' : ''}`} aria-current={t.id === current} onClick={() => t.id !== current && go('viaje', t.id)}><Icon name="route" /><span><strong>{t.name}</strong><small>{[t.startDate, t.endDate].filter(Boolean).map((d) => formatDate(d, { day: 'numeric', month: 'short', year: 'numeric' })).join(' – ') || 'Sin fechas'}</small></span></button></li>)}</ul>;
  return (
    <div className="stack pad">
      <div className="row"><button type="button" className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" /> Nuevo viaje</button><button type="button" className="btn" onClick={() => go()}><Icon name="folder" /> Organizar</button></div>
      {rows(trips.filter((t) => !t.folderId || !known.has(t.folderId)))}
      {folders.map((f) => { const list = trips.filter((t) => t.folderId === f.id); return list.length ? <section key={f.id}><h3><Icon name="folder" size={15} /> {f.name}</h3>{rows(list)}</section> : null; })}
      {adding && <NewTrip folderId={null} onClose={() => setAdding(false)} />}
    </div>
  );
}

export type Status = 'all' | 'pending' | 'visited';
export const matches = (p: Place, cats: Map<string, Category>, status: Status) => {
  const known = p.categoryIds.map((id) => cats.get(id)).filter((c) => !!c);
  return (!known.length || known.some((c) => !c.hidden)) && (status === 'all' || !!p.visitedAt === (status === 'visited'));
};

export function PlacesPanel({ data, visible, status, onStatus, onPick, selected }: { data: TripData; visible: Place[]; status: Status; onStatus: (s: Status) => void; onPick: (id: string) => void; selected?: string }) {
  const [q, setQ] = useState('');
  const list = visible.filter((p) => norm([p.name, p.city, p.notes].join(' ')).includes(norm(q)));
  if (!data.places.length) return <Empty icon="pin" title="Todavía no hay lugares">Búscalos arriba del mapa o marca un punto con el botón «Marcar punto».</Empty>;
  return (
    <div className="stack pad">
      <div className="cols"><div className="field"><label htmlFor="pq" className="sr">Filtrar lugares</label><input id="pq" type="search" placeholder="Filtrar por nombre, ciudad o nota" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Select hideLabel label="Estado" value={status} onChange={(v) => onStatus(v as Status)}><option value="all">Todos</option><option value="pending">Pendientes</option><option value="visited">Visitados</option></Select></div>
      <p className="muted">{list.length} de {data.places.length} lugares</p>
      <ul className="list">{list.map((p) => {
        const c = data.categories.get(p.categoryIds[0]);
        return <li key={p.id}><button type="button" className={`list-row ${selected === p.id ? 'selected' : ''}`} onClick={() => onPick(p.id)}><i className="cat-dot" style={{ background: c?.color ?? '#76706a' }}><Icon name={c?.icon ?? 'pin'} size={14} /></i><span><strong>{p.name}</strong><small>{[p.city, c?.name].filter(Boolean).join(' · ')}</small></span>{p.visitedAt && <Icon name="check" size={16} />}</button></li>;
      })}</ul>
    </div>
  );
}

export function CategoriesPanel({ places }: { places: Place[] }) {
  const cats = useCategories();
  const [edit, setEdit] = useState<string | null>(null);
  const all = cats.every((c) => !c.hidden);
  return (
    <div className="stack pad">
      <div className="row"><button type="button" className="btn" onClick={() => { for (const c of cats) if (c.hidden !== all) void patch('category', c.id, { hidden: all }); }}><Icon name={all ? 'eyeOff' : 'eye'} /> {all ? 'Ocultar todas' : 'Mostrar todas'}</button>
        <button type="button" className="btn" onClick={() => void create('category', { name: 'Nueva categoría', color: '#0b7d8c', icon: 'star', hidden: false, group: 'attraction', order: orderEnd(cats) }).then((c) => setEdit(c.id))}><Icon name="plus" /> Nueva</button></div>
      <p className="muted">Las categorías son comunes a todos tus viajes.</p>
      <ul className="list">{cats.map((c) => (
        <li key={c.id}><div className={`list-row ${c.hidden ? 'off' : ''}`}>
          <i className="cat-dot" style={{ background: c.color }}><Icon name={c.icon} size={14} /></i><span><strong>{c.name}</strong></span><span className="muted">{places.filter((p) => p.categoryIds.includes(c.id)).length}</span>
          <IconButton icon="edit" label={`Editar ${c.name}`} active={edit === c.id} onClick={() => setEdit(edit === c.id ? null : c.id)} />
          <IconButton icon={c.hidden ? 'eyeOff' : 'eye'} label={`${c.hidden ? 'Mostrar' : 'Ocultar'} ${c.name}`} onClick={() => void patch('category', c.id, { hidden: !c.hidden })} /></div>
          {edit === c.id && <div className="stack cat-edit">
            <Field label="Nombre" value={c.name} onSave={(name) => name.trim() && void patch('category', c.id, { name: name.trim() })} />
            <div className="cols"><div className="field"><label htmlFor="cc">Color</label><input id="cc" type="color" value={c.color} onChange={(e) => void patch('category', c.id, { color: e.target.value })} /></div>
              <Select label="Cuenta como" value={c.group} onChange={(v) => void patch('category', c.id, { group: v as CategoryGroup })}><option value="attraction">Atracción</option><option value="food">Restaurante</option><option value="lodging">Alojamiento</option><option value="transport">Transporte</option><option value="other">Otro</option></Select></div>
            <div className="icons" role="group" aria-label="Icono">{CATEGORY_ICONS.map((i) => <IconButton key={i} icon={i} label={i} active={c.icon === i} onClick={() => void patch('category', c.id, { icon: i })} />)}</div>
            <button type="button" className="btn danger" onClick={async () => { const ids = await remove([c.id]); toast('Categoría eliminada. Los lugares se conservan.', { undo: () => void restore(ids) }); }}><Icon name="trash" /> Eliminar</button>
          </div>}</li>))}</ul>
    </div>
  );
}

export function Overview({ data, days }: { data: TripData; days: Day[] }) {
  const s = placeStats(data.places, data.categories);
  const t = sumTotals(days.map((d) => dayTotals(d, data.stops.get(d.id)!, data.placeMap, data.legs)));
  const max = s.byCategory[0]?.count ?? 1;
  const issues = days.reduce((n, d) => n + data.notices.get(d.id)!.length, 0);
  const spent = new Map<string, number>();
  for (const e of data.expenses) spent.set(e.currency, (spent.get(e.currency) ?? 0) + e.amount);
  return (
    <div className="stack pad">
      {data.trip.description && <p>{data.trip.description}</p>}
      <dl className="facts">
        <dt>Días</dt><dd>{days.length}</dd><dt>Atracciones</dt><dd>{s.attractions}</dd><dt>Restaurantes</dt><dd>{s.restaurants}</dd><dt>Alojamientos</dt><dd>{s.lodgings}</dd>
        <dt>Distancia prevista</dt><dd>{t.meters ? formatDistance(t.meters) : 'Sin datos'}</dd><dt>Conducción</dt><dd>{t.driveSeconds ? formatDuration(t.driveSeconds / 60) : 'Sin datos'}</dd>
        {!!t.transitSeconds && <><dt>Transporte público</dt><dd>{formatDuration(t.transitSeconds / 60)}</dd></>}
        {!!t.pause && <><dt>Paradas en vistas</dt><dd>{formatDuration(t.pause)}</dd></>}
        <dt>Visitados</dt><dd>{s.visited} de {data.places.length}</dd>
        {!!spent.size && <><dt>Gastado</dt><dd>{[...spent].map(([c, a]) => `${a.toLocaleString('es')} ${c}`).join(' + ')}</dd></>}
        <dt>Avisos en los días</dt><dd>{issues}</dd>
      </dl>
      {!!t.missing && <p className="note">Faltan {t.missing} {t.missing === 1 ? 'tramo' : 'tramos'}: los totales están incompletos.</p>}
      <p className="hint">Distancias y tiempos estimados con OpenStreetMap, sin tráfico.{!!t.transitSeconds && ' Transporte público: horarios de Transitous, con la espera incluida.'}</p>
      <h3>Ciudades</h3><p>{s.cities.join(', ') || <span className="muted">Aparecerán al agregar lugares.</span>}</p>
      <h3>Lugares por categoría</h3>
      {s.byCategory.length ? <ul className="bars">{s.byCategory.map(({ category: c, count }) => <li key={c.id}><span>{c.name}</span><b>{count}</b><i style={{ width: `${(count / max) * 100}%`, background: c.color }} /></li>)}</ul> : <p className="muted">Sin lugares todavía.</p>}
    </div>
  );
}
