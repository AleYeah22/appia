import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, patch } from '../../db/db';
import { sliceLine, type Point } from '../../domain/geo';
import type { Folder } from '../../domain/types';
import { MapCanvas } from '../../map/MapCanvas';
import type { LineSpec, MapAdapter, MarkerSpec } from '../../map/types';
import { download, exportJson, fileName, placesCsv } from '../../export/exports';
import { Empty, fail, Field, IconButton, Modal } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { go } from '../../ui/router';
import { addItinerary, DAY_COLORS, dayTitle, deleteWithUndo, useAutoLegs, useTrip, type TripData } from '../data';
import { TripForm } from '../trips/Home';
import { SyncBadge } from '../SyncBadge';
import { LostNotice, ShareDialog } from '../Share';
import { DraftCard, draftFromPoint, SearchBox, type Draft } from './AddPlace';
import { DayBoard } from './DayBoard';
import { DayEditor, StopEditor } from './Editors';
import { CategoriesPanel, matches, Overview, PlacesPanel, TripsPanel, type Status } from './Panels';
import { PlaceCard } from './PlaceCard';
import { dragNode, findLeg, legPoints, RouteEditor, applyTool, type Tool } from './RouteEditor';

type Tab = 'trips' | 'days' | 'places' | 'categories' | 'overview';
type Sel = { kind: 'place' | 'stop' | 'day' | 'leg'; id: string } | null;

export function mapLines(data: TripData, dayIds: string[], colorOf: (id: string) => string): LineSpec[] {
  return dayIds.flatMap((id) => {
    const s = data.schedules.get(id);
    return [...(s?.stops ?? []), s?.closing].flatMap((x): LineSpec[] => {
      if (!x?.need) return [];
      const ref = 'stop' in x ? x.stop.id : `closing:${id}`, points = legPoints(x.need, x.leg);
      return [
        ...(x.plan?.highlights ?? []).map((h) => ({ id: ref, color: colorOf(id), highlight: true, points: sliceLine(points, h.a, h.b) })),
        // Línea punteada = traslado sin trazado real.
        { id: ref, color: colorOf(id), points, dashed: !x.leg?.polyline },
      ];
    });
  });
}

export function Planner({ tripId }: { tripId: string }) {
  const data = useTrip(tripId);
  if (data === undefined) return null;
  if (!data) return <Empty icon="route" title="Este viaje no está en este dispositivo"><button type="button" className="btn primary" onClick={() => go()}>Ver mis viajes</button></Empty>;
  return <PlannerView data={data} />;
}
function PlannerView({ data }: { data: TripData }) {
  const { trip } = data;
  const [tab, setTab] = useState<Tab>('days');
  const [mobileMap, setMobileMap] = useState(true);
  const [board, setBoard] = useState(false);
  const [sel, setSel] = useState<Sel>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [picking, setPicking] = useState(false);
  const [status, setStatus] = useState<Status>('all');
  const [dayFilter, setDayFilter] = useState('all');
  const [editTrip, setEditTrip] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [itPick, setItPick] = useState(() => localStorage.getItem(`ad-iter-it-${trip.id}`) ?? '');
  const map = useRef<MapAdapter | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const folders = (useLiveQuery(() => db.entities.where('kind').equals('folder').filter((f) => !f.deletedAt).toArray(), []) ?? []) as Folder[];

  const itinerary = data.itineraries.find((i) => i.id === itPick) ?? data.itineraries[0];
  const days = useMemo(() => data.days.filter((d) => d.itineraryId === itinerary?.id), [data.days, itinerary?.id]);
  const focus = days.some((d) => d.id === dayFilter) ? dayFilter : 'all';
  const shownDays = focus === 'all' ? days : days.filter((d) => d.id === focus);
  const shownIds = shownDays.map((d) => d.id).join();
  useAutoLegs(data, days.map((d) => d.id));

  const visible = useMemo(() => data.places.filter((p) => matches(p, data.categories, status)), [data.places, data.categories, status]);
  const selPlace = sel?.kind === 'place' ? sel.id : sel?.kind === 'stop' ? [...data.stops.values()].flat().find((s) => s.id === sel.id)?.placeId : undefined;
  const markers = useMemo<MarkerSpec[]>(() => {
    const order = new Map<string, string>();
    if (focus !== 'all') data.stops.get(focus)!.filter((s) => s.placeId).forEach((s, i) => order.set(s.placeId!, order.has(s.placeId!) ? `${order.get(s.placeId!)}·${i + 1}` : String(i + 1)));
    const list: MarkerSpec[] = visible.filter((p) => focus === 'all' || order.has(p.id) || p.id === selPlace || [data.days.find((d) => d.id === focus)].some((d) => d && [d.startPlaceId, d.endPlaceId, d.lodgingPlaceId].includes(p.id))).map((p) => {
      const c = data.categories.get(p.categoryIds[0]);
      return { id: p.id, lat: p.lat, lng: p.lng, name: p.name, color: c?.color ?? '#76706a', icon: c?.icon ?? 'pin', badge: order.get(p.id), selected: p.id === selPlace, visited: !!p.visitedAt };
    });
    // Vistas siempre visibles; los demás puntos, solo al editar su traslado.
    for (const d of focus === 'all' ? days : days.filter((x) => x.id === focus)) {
      const s = data.schedules.get(d.id)!;
      for (const x of [...s.stops, s.closing]) {
        if (!x?.plan) continue;
        const ref = 'stop' in x ? x.stop.id : `closing:${d.id}`, editing = sel?.kind === 'leg' && sel.id === ref;
        const base = { small: true, draggable: editing, color: '#17262b' };
        for (const n of x.plan.nodes) if (editing || n.type === 'view') list.push({ ...base, id: editing ? `node|${n.id}` : `leg|${ref}|${n.id}`, lat: n.lat, lng: n.lng, name: n.name || (n.type === 'view' ? 'Vista' : 'Punto de paso'), icon: n.type === 'view' ? 'camera' : 'route' });
        for (const h of x.plan.highlights) {
          if (editing) for (const end of ['a', 'b'] as const) list.push({ ...base, id: `mark|${h.id}|${end}`, ...h[end], name: `${h.name || 'Tramo destacado'}, ${end === 'a' ? 'inicio' : 'fin'}`, icon: 'star' });
          else if (h.view) list.push({ ...base, id: `leg|${ref}|${h.id}`, ...h.a, name: h.name || 'Vista', icon: 'camera' });
        }
      }
    }
    if (tool?.type === 'highlight' && tool.a) list.push({ id: 'mark-start', ...tool.a, name: 'Inicio del tramo', color: '#17262b', icon: 'star', small: true });
    if (draft) list.push({ id: 'draft', lat: draft.lat, lng: draft.lng, name: draft.name || 'Punto nuevo', color: '#f4b41a', icon: 'plus', selected: true });
    return list;
  }, [visible, focus, data.stops, data.days, data.categories, data.schedules, days, sel, tool, selPlace, draft]);
  const lines = useMemo(() => mapLines(data, shownIds ? shownIds.split(',') : [], (id) => DAY_COLORS[days.findIndex((d) => d.id === id) % DAY_COLORS.length]), [data, shownIds, days]);

  const openLeg = (id: string) => {
    const r = findLeg(data, id);
    if (!r) return;
    setDraft(null); setPicking(false); setTool(null); setBoard(false); setMobileMap(true); setSel({ kind: 'leg', id });
    map.current?.fit(legPoints(r.need, r.leg));
  };
  const legRef = sel?.kind === 'leg' ? findLeg(data, sel.id) : undefined;
  const touch = (p: Point) => {
    if (picking) void draftFromPoint(p).then(startDraft);
    else if (tool && legRef) applyTool(legRef, tool, p).then(setTool).catch(fail);
  };
  const openPlace = (id: string, fly = true) => { setDraft(null); setSel({ kind: 'place', id }); const p = data.placeMap.get(id); if (p && fly) map.current?.flyTo(p); };
  const startDraft = (d: Draft) => { setSel(null); setDraft(d); setPicking(false); setBoard(false); setMobileMap(true); map.current?.flyTo(d, d.key === 'place' ? 11 : undefined); };

  const stop = sel?.kind === 'stop' ? [...data.stops.values()].flat().find((s) => s.id === sel.id) : undefined;
  const day = sel?.kind === 'day' ? days.find((d) => d.id === sel.id) : undefined;
  const place = sel?.kind === 'place' ? data.placeMap.get(sel.id) : undefined;
  const panel = legRef ? { title: 'Ruta', body: <RouteEditor key={legRef.id} r={legRef} tool={tool} onTool={setTool} /> } : place ? { title: 'Lugar', body: <PlaceCard key={place.id} place={place} data={data} days={days} onDraft={startDraft} onShow={() => { setBoard(false); setMobileMap(true); if (matchMedia('(max-width: 860px)').matches) setSel(null); map.current?.flyTo(place, 15); }} /> }
    : stop ? { title: 'Actividad', body: <StopEditor key={stop.id} stop={stop} data={data} days={days} onPlace={(id) => openPlace(id)} onLeg={openLeg} /> }
      : day ? { title: dayTitle(day, days.indexOf(day)), body: <DayEditor key={day.id} day={day} days={days} data={data} onPrint={() => go('imprimir', trip.id, itinerary!.id, day.id)} /> } : null;

  const boardProps = { data, days, itineraryId: itinerary?.id ?? '', dayFilter: focus, onFilter: (id: string) => { setDayFilter(id); setBoard(false); setMobileMap(true); }, selected: sel?.id, onLeg: openLeg, onStop: (s: { id: string; placeId: string | null }) => { setDraft(null); setSel({ kind: 'stop', id: s.id }); const p = data.placeMap.get(s.placeId ?? ''); if (p) map.current?.flyTo(p); }, onDay: (d: { id: string }) => { setDraft(null); setSel({ kind: 'day', id: d.id }); } };
  const tabs: [Tab, string, string][] = [['trips', 'Viajes', 'route'], ['days', 'Días', 'calendar'], ['places', 'Lugares', 'pin'], ['categories', 'Categorías', 'tags'], ['overview', 'Resumen', 'stats']];

  return (
    <div className={`planner ${panel ? 'has-panel' : ''} ${mobileMap ? 'show-map' : 'show-side'}`}>
      <header className="topbar">
        <IconButton icon="chevLeft" label="Todos los viajes" onClick={() => go()} />
        <button type="button" className="trip-name" title="Editar datos del viaje" onClick={() => setEditTrip(true)}><strong>{trip.name}</strong></button>
        <span className="spacer" />
        <SyncBadge />
        <button type="button" className="btn on-dark" aria-label="En viaje" onClick={() => go('en-viaje', trip.id)}><Icon name="phone" /> <span>En viaje</span></button>
        <IconButton icon="users" label="Compartir viaje" onClick={() => setSharing(true)} />
        <IconButton icon="download" label="Exportar e imprimir" onClick={() => setExporting(true)} />
        <span className="wide-only"><IconButton icon="settings" label="Ajustes" onClick={() => go('ajustes')} /></span>
      </header>
      <aside className="side" aria-label="Contenido del viaje">
        <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button type="button" role="tab" key={k} aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
        <div className="scroll">
          <LostNotice trip={trip} />
          {tab === 'trips' && <TripsPanel current={trip.id} />}
          {tab === 'days' && <>
            <ItineraryBar data={data} current={itinerary?.id ?? ''} onPick={(id) => { localStorage.setItem(`ad-iter-it-${trip.id}`, id); setItPick(id); setSel(null); setDayFilter('all'); }} board={board} onBoard={() => setBoard(!board)} />
            {itinerary && !board && <DayBoard {...boardProps} layout="list" />}
            {board && <p className="muted pad">Los días se muestran en columnas.</p>}
          </>}
          {tab === 'places' && <PlacesPanel data={data} visible={visible} status={status} onStatus={setStatus} selected={selPlace ?? undefined} onPick={(id) => openPlace(id)} />}
          {tab === 'categories' && <CategoriesPanel places={data.places} />}
          {tab === 'overview' && <Overview data={data} days={days} />}
        </div>
      </aside>
      <main className="center">
        <MapCanvas markers={markers} lines={lines} handle={map} fitKey={`${trip.id}|${focus}`} picking={picking || !!tool}
          onMarker={(id) => { const m = tool && markers.find((x) => x.id === id); if (m) touch({ lat: m.lat, lng: m.lng }); else if (data.placeMap.has(id)) openPlace(id, false); else if (id.startsWith('leg|')) openLeg(id.split('|')[1]); }}
          onLine={(id, p) => { if (picking || tool) touch(p); else openLeg(id); }}
          onDrag={(id, p) => { if (legRef) dragNode(legRef, id, p).catch(fail); }}
          onClick={touch} />
        <div className="map-top">
          <SearchBox near={() => (data.places.length ? map.current?.center() ?? null : null)} onPick={startDraft} />
          <button type="button" className={`btn ${picking ? 'on' : ''}`} aria-pressed={picking} onClick={() => setPicking(!picking)}><Icon name="pin" /> {picking ? 'Toca el mapa' : 'Marcar punto'}</button>
          {focus !== 'all' && <button type="button" className="btn on" onClick={() => setDayFilter('all')}>Solo {dayTitle(shownDays[0], days.indexOf(shownDays[0]))} <Icon name="close" size={15} /></button>}
        </div>
        {draft && <DraftCard key={`${draft.lat},${draft.lng}`} draft={draft} data={data} days={days} defaultDay={focus === 'all' ? '' : focus} onCancel={() => setDraft(null)} onDone={(id) => { setDraft(null); setSel({ kind: 'place', id }); }} />}
        {board && itinerary && <div className="board"><div className="row pad"><strong>{itinerary.name}</strong><span className="spacer" /><button type="button" className="btn" onClick={() => setBoard(false)}><Icon name="map" /> Volver al mapa</button></div><DayBoard {...boardProps} layout="columns" /></div>}
      </main>
      {panel && <aside className={`detail ${legRef ? 'route-panel' : ''}`} aria-label={panel.title}><header><h2>{panel.title}</h2><IconButton icon="close" label="Cerrar panel" onClick={() => { setSel(null); setTool(null); }} /></header><div className="scroll">{panel.body}</div></aside>}
      <nav className="bottom" aria-label="Secciones">
        <button type="button" aria-current={mobileMap && !sel} onClick={() => { setMobileMap(true); setBoard(false); setSel(null); }}><Icon name="map" />Mapa</button>
        {tabs.map(([k, l, i]) => <button type="button" key={k} aria-current={!mobileMap && tab === k && !sel} onClick={() => { setTab(k); setMobileMap(false); setBoard(false); setSel(null); }}><Icon name={i} />{l}</button>)}
      </nav>
      {editTrip && <TripForm trip={trip} folders={folders} onClose={() => setEditTrip(false)} />}
      {sharing && <ShareDialog trip={trip} onClose={() => setSharing(false)} />}
      {exporting && <Modal title="Exportar" onClose={() => setExporting(false)}><div className="stack export-list">
        <button type="button" className="btn" disabled={!itinerary} onClick={() => go('imprimir', trip.id, itinerary!.id)}><Icon name="print" /><span><strong>Itinerario para imprimir o guardar en PDF</strong><small>Horarios, traslados, direcciones y notas</small></span></button>
        <button type="button" className="btn" onClick={() => download(`${fileName(trip.name)}-lugares.csv`, placesCsv(data.places, data.categories), 'text/csv;charset=utf-8')}><Icon name="list" /><span><strong>Lista de lugares (CSV)</strong><small>Para Excel o Google Sheets</small></span></button>
        <button type="button" className="btn" onClick={() => exportJson([trip.id]).then((j) => download(`${fileName(trip.name)}.appia.json`, j, 'application/json')).catch(fail)}><Icon name="drive" /><span><strong>Copia completa del viaje</strong><small>Con fotos. Se puede importar en otro dispositivo</small></span></button>
        <p className="muted">Los enlaces de Google Maps de cada jornada están al pie de cada día.</p>
      </div></Modal>}
    </div>
  );
}

function ItineraryBar({ data, current, onPick, board, onBoard }: { data: TripData; current: string; onPick: (id: string) => void; board: boolean; onBoard: () => void }) {
  const [edit, setEdit] = useState(false);
  const it = data.itineraries.find((i) => i.id === current);
  return (
    <div className="it-bar">
      {edit && it ? <Field hideLabel label="Nombre del itinerario" value={it.name} onSave={(name) => name.trim() && void patch('itinerary', it.id, { name: name.trim() })} />
        : <select aria-label="Itinerario" value={current} onChange={(e) => onPick(e.target.value)}>{data.itineraries.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>}
      <IconButton icon={edit ? 'check' : 'edit'} label={edit ? 'Listo' : 'Renombrar itinerario'} onClick={() => setEdit(!edit)} />
      {edit && data.itineraries.length > 1 && it && <IconButton icon="trash" danger label="Eliminar itinerario" onClick={() => { setEdit(false); void deleteWithUndo(data.trip.id, it.id, `Se eliminó «${it.name}».`); }} />}
      <IconButton icon="plus" label="Nuevo itinerario" onClick={() => void addItinerary(data.trip.id, `Itinerario ${data.itineraries.length + 1}`, data.itineraries).then(onPick)} />
      <IconButton icon="columns" label="Ver días en columnas" active={board} onClick={onBoard} />
    </div>
  );
}
