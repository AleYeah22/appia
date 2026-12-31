import { useEffect, useMemo, useRef, useState } from 'react';
import { create, orderAt, patch } from '../../db/db';
import type { Day, Stop, TransitStep } from '../../domain/types';
import { straightMeters, type Point } from '../../domain/geo';
import { formatDate, formatDistance, formatDuration, formatTime, isoDate } from '../../domain/format';
import { navigateLink } from '../../export/exports';
import { route, type Route } from '../../services/open';
import { transitNow } from '../../services/transit';
import { MapCanvas } from '../../map/MapCanvas';
import type { MarkerSpec } from '../../map/types';
import { Empty, fail, IconButton, Modal, toast } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { go } from '../../ui/router';
import { calcLeg, DAY_COLORS, dayTitle, deleteWithUndo, missingLegs, STOP_KINDS, stopName, stopTypeFor, toggleVisited, useAutoLegs, useTrip, type TripData } from '../data';
import { SyncBadge } from '../SyncBadge';
import { LostNotice } from '../Share';
import { DraftCard, SearchBox, type Draft } from '../planner/AddPlace';
import { LegLine, linksFor } from '../planner/DayBoard';
import { StopEditor } from '../planner/Editors';
import { Nearby } from '../planner/Nearby';
import { PlaceCard } from '../planner/PlaceCard';
import { mapLines } from '../planner/Planner';
import { stepText } from '../planner/StepList';

type Tab = 'today' | 'map' | 'near' | 'money';

function useLocation() {
  const [on, setOn] = useState(false);
  const [at, setAt] = useState<Point | null>(null);
  useEffect(() => {
    if (!on) return;
    if (!navigator.geolocation) { fail(new Error('Este dispositivo no ofrece ubicación.')); setOn(false); return; }
    const id = navigator.geolocation.watchPosition((p) => setAt({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) => { if (e.code === e.PERMISSION_DENIED) { setOn(false); fail(new Error('No hay permiso de ubicación. Actívalo en los ajustes del navegador.')); } }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [on]);
  return { at, on, start: () => setOn(true) };
}

export function Travel({ tripId }: { tripId: string }) {
  const data = useTrip(tripId);
  if (data === undefined) return null;
  if (!data) return <Empty icon="route" title="Este viaje no está en este dispositivo">Conecta Drive o importa el archivo del viaje. <button type="button" className="btn primary" onClick={() => go()}>Ver mis viajes</button></Empty>;
  return <TravelView data={data} />;
}
function TravelView({ data }: { data: TripData }) {
  const { trip } = data;
  const [tab, setTab] = useState<Tab>('today');
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useState<{ kind: 'stop' | 'place' | 'closed'; id: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [prep, setPrep] = useState(false);
  const loc = useLocation();

  const saved = localStorage.getItem(`ad-iter-it-${trip.id}`);
  const itId = data.itineraries.find((i) => i.id === saved)?.id ?? data.itineraries[0]?.id;
  const days = data.days.filter((d) => d.itineraryId === itId);
  const today = isoDate();
  const day = days.find((d) => d.id === picked) ?? days.find((d) => d.date === today) ?? days[0];
  useAutoLegs(data, day ? [day.id] : []);
  const index = day ? days.indexOf(day) : -1;
  const schedule = day ? data.schedules.get(day.id)! : undefined;
  const next = schedule?.stops.find((x) => !x.stop.visitedAt);
  const color = DAY_COLORS[Math.max(0, index) % DAY_COLORS.length];

  const markers = useMemo<MarkerSpec[]>(() => {
    const seen = new Map<string, MarkerSpec>();
    let n = 0;
    for (const { stop, place: p } of schedule?.stops ?? []) if (p) {
      n++;
      const c = data.categories.get(p.categoryIds[0]), old = seen.get(p.id);
      seen.set(p.id, { id: p.id, lat: p.lat, lng: p.lng, name: p.name, color: c?.color ?? '#76706a', icon: c?.icon ?? 'pin', badge: old ? `${old.badge}·${n}` : String(n), visited: !!stop.visitedAt, selected: next?.place?.id === p.id });
    }
    return [...seen.values()];
  }, [schedule, data.categories, next?.place?.id]);
  const lines = useMemo(() => (day ? mapLines(data, [day.id], () => color) : []), [data, day?.id, color]);

  const pickDraft = (d: Draft) => { setOpen(null); setAdding(false); setDraft(d); };
  const stop = open?.kind !== 'place' ? [...data.stops.values()].flat().find((s) => s.id === open?.id) : undefined;
  const place = open?.kind === 'place' ? data.placeMap.get(open.id) : undefined;
  const near = loc.at ?? next?.place ?? null;

  return (
    <div className="travel">
      <header className="topbar"><IconButton icon="chevLeft" label="Todos los viajes" onClick={() => go()} /><strong className="trip-name">{trip.name}</strong><span className="spacer" /><SyncBadge /><IconButton icon="monitor" label="Modo planificación" onClick={() => go('viaje', trip.id)} /></header>
      {day ? <div className="day-switch" style={{ '--day': color } as never}>
        <IconButton icon="chevLeft" label="Día anterior" disabled={index <= 0} onClick={() => setPicked(days[index - 1].id)} />
        <label><span className="sr">Día</span><select value={day.id} onChange={(e) => setPicked(e.target.value)}>{days.map((d, i) => <option key={d.id} value={d.id}>{dayTitle(d, i)}</option>)}</select><small>{day.date === today ? 'Hoy' : formatDate(day.date, { weekday: 'long', day: 'numeric', month: 'long' }) || 'Sin fecha'}</small></label>
        <IconButton icon="chevRight" label="Día siguiente" disabled={index >= days.length - 1} onClick={() => setPicked(days[index + 1].id)} />
      </div> : <Empty icon="calendar" title="Este itinerario no tiene días"><button type="button" className="btn primary" onClick={() => go('viaje', trip.id)}>Planificar</button></Empty>}

      <main className={tab === 'map' ? 'full' : ''}>
        {day && schedule && tab === 'today' && <div className="stack pad">
          <LostNotice trip={trip} />
          {next ? <NextCard key={next.stop.id} data={data} x={next} loc={loc} onOpen={() => setOpen({ kind: next.place ? 'place' : 'stop', id: next.place?.id ?? next.stop.id })} onClosed={() => setOpen({ kind: 'closed', id: next.stop.id })} />
            : <Empty icon={schedule.stops.length ? 'check' : 'calendar'} title={schedule.stops.length ? 'Completaste todas las actividades del día' : 'No hay actividades en este día'} />}
          {day.notes && <p className="note">{day.notes}</p>}
          <Timeline data={data} day={day} nextId={next?.stop.id} onOpen={(s) => setOpen({ kind: 'stop', id: s.id })} />
          <button type="button" className="btn big" onClick={() => setAdding(true)}><Icon name="plus" /> Agregar un lugar</button>
          {linksFor(data, day, 3).map((l, i, a) => <a key={l} className="btn big" href={l} target="_blank" rel="noreferrer"><Icon name="route" /> Recorrido en Google Maps{a.length > 1 && ` (parte ${i + 1} de ${a.length})`}</a>)}
          <button type="button" className="btn big" onClick={() => setPrep(true)}><Icon name="download" /> Preparar para usar sin internet</button>
        </div>}
        {day && tab === 'map' && <MapCanvas markers={markers} lines={lines} user={loc.at} fitKey={day.id} onMarker={(id) => setOpen({ kind: 'place', id })} />}
        {tab === 'near' && <div className="stack pad"><h2>Cerca de {loc.at ? 'tu ubicación' : next?.place?.name ?? '…'}</h2>
          {!loc.on && <button type="button" className="btn big" onClick={loc.start}><Icon name="locate" /> Usar mi ubicación</button>}
          {near ? <Nearby point={{ lat: near.lat, lng: near.lng }} onPick={pickDraft} /> : <p className="muted">Activa la ubicación para buscar alrededor.</p>}
          <p className="hint"><Icon name="cloudOff" size={14} /> Esta búsqueda necesita internet.</p></div>}
        {tab === 'money' && <Money data={data} day={day} />}
      </main>

      <nav className="bottom" aria-label="Secciones">{([['today', 'Día', 'calendar'], ['map', 'Mapa', 'map'], ['near', 'Cerca', 'search'], ['money', 'Gastos', 'wallet']] as const).map(([k, l, i]) => <button type="button" key={k} aria-current={tab === k} onClick={() => setTab(k)}><Icon name={i} size={22} />{l}</button>)}</nav>

      {place && <Modal title="Lugar" onClose={() => setOpen(null)}><PlaceCard key={place.id} place={place} data={data} days={days} onDraft={pickDraft} /></Modal>}
      {stop && open?.kind === 'stop' && <Modal title="Actividad" onClose={() => setOpen(null)}><StopEditor key={stop.id} stop={stop} data={data} days={days} onPlace={(id) => setOpen({ kind: 'place', id })} /></Modal>}
      {stop && open?.kind === 'closed' && <Modal title="Alternativas" onClose={() => setOpen(null)}><Alternatives data={data} stop={stop} onDone={() => setOpen(null)} onDraft={pickDraft} /></Modal>}
      {adding && <Modal title="Agregar un lugar" onClose={() => setAdding(false)}><div className="add-modal"><SearchBox near={() => near} onPick={pickDraft} /><p className="hint">La búsqueda necesita internet.</p>
        {loc.at ? <button type="button" className="btn big" onClick={() => pickDraft({ name: '', ...loc.at! })}><Icon name="locate" /> Guardar el lugar donde estoy</button> : <button type="button" className="btn big" onClick={loc.start}><Icon name="locate" /> Usar mi ubicación</button>}</div></Modal>}
      {draft && <Modal title="Nuevo lugar" onClose={() => setDraft(null)}><DraftCard draft={draft} data={data} days={days} defaultDay={day?.id} onCancel={() => setDraft(null)} onDone={() => { setDraft(null); setTab('today'); }} /></Modal>}
      {prep && <Prepare data={data} days={days} onClose={() => setPrep(false)} />}
    </div>
  );
}

function NextCard({ data, x, loc, onOpen, onClosed }: { data: TripData; x: NonNullable<ReturnType<TripData['schedules']['get']>>['stops'][number]; loc: ReturnType<typeof useLocation>; onOpen: () => void; onClosed: () => void }) {
  const { stop, place: p } = x;
  const [eta, setEta] = useState<{ from: Point; r: Route & { steps?: TransitStep[] }; at: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const last = useRef<{ from: Point; at: number } | null>(null);
  const at = loc.at, transit = stop.mode === 'transit';
  useEffect(() => { last.current = null; setEta(null); setError(null); }, [p?.lat, p?.lng, stop.mode]);
  useEffect(() => {
    // Recalcula solo tras moverse, para no saturar un servicio gratuito.
    if (!at || !p || (last.current && (straightMeters(last.current.from, at) < (transit ? 500 : 300) || Date.now() - last.current.at < (transit ? 300000 : 45000)))) return;
    last.current = { from: at, at: Date.now() };
    const mine = last.current;
    (stop.mode === 'transit' ? transitNow(at, p) : route(at, p, stop.mode)).then((r) => { if (last.current === mine) { setEta({ from: at, r, at: Date.now() }); setError(null); } }).catch((e: Error) => setError(e.message));
  }, [at, p?.lat, p?.lng, stop.mode]);
  const notices = data.notices.get(stop.dayId)!.filter((n) => n.stopId === stop.id && /cerra/i.test(n.text));
  return (
    <section className="next" aria-label="Siguiente actividad">
      <span className="next-label">Siguiente{x.start !== null && ` · ${x.estimated ? '≈ ' : ''}${formatTime(x.start)}`}</span>
      <h2>{stopName(stop, p)}</h2>
      {p && <p>{[p.address, p.city].filter(Boolean).join(', ')}</p>}
      {p && (eta ? <p className="eta"><strong>{formatDuration(eta.r.seconds / 60)}</strong> · {formatDistance(eta.r.meters)} desde tu ubicación <small>({transit ? 'según horarios' : 'sin tráfico'}, {formatTime(new Date(eta.at).getHours() * 60 + new Date(eta.at).getMinutes())})</small></p>
        : at ? <p className="eta"><strong>{formatDistance(straightMeters(at, p))}</strong> en línea recta{error ? ` · ${error}` : ' · calculando ruta…'}</p>
          : loc.on ? <p>Buscando tu ubicación…</p> : <button type="button" className="link" onClick={loc.start}><Icon name="locate" size={16} /> ¿Cuánto me falta para llegar?</button>)}
      {p && eta?.r.steps && <ul className="steps">{eta.r.steps.filter((s) => s.mode !== 'WALK').map((s, i) => <li key={i}>{stepText(s)}</li>)}</ul>}
      {p?.openingHours && <p><Icon name="clock" size={15} /> {p.openingHours}</p>}
      {notices.map((n) => <p key={n.text} className="notice warn"><Icon name="warn" size={15} /> {n.text}</p>)}
      <div className="next-actions">
        {p && <a className="btn accent big" href={navigateLink(p, stop.mode)} target="_blank" rel="noreferrer"><Icon name="navigate" /> Navegar</a>}
        <button type="button" className="btn big" onClick={() => void toggleVisited(stop).then(() => toast('Marcado como visitado.', { undo: () => void toggleVisited({ ...stop, visitedAt: 1 }) }))}><Icon name="check" /> Visitado</button>
        <button type="button" className="btn big" onClick={onOpen}><Icon name="info" /> Ver datos</button>
        {p && <button type="button" className="btn big" onClick={onClosed}><Icon name="undo" /> Está cerrado</button>}
      </div>
    </section>
  );
}

function Timeline({ data, day, nextId, onOpen }: { data: TripData; day: Day; nextId?: string; onOpen: (s: Stop) => void }) {
  const [sorting, setSorting] = useState(false);
  const s = data.schedules.get(day.id)!;
  const list = s.stops.map((x) => x.stop);
  const move = (i: number, dir: -1 | 1) => {
    const rest = list.filter((_, k) => k !== i);
    void patch('stop', list[i].id, { order: orderAt(rest, i + dir) });
  };
  if (!list.length) return null;
  return (
    <section><div className="row"><h2>Línea de tiempo</h2><span className="spacer" />{list.length > 1 && <button type="button" className="btn" aria-pressed={sorting} onClick={() => setSorting(!sorting)}>{sorting ? 'Listo' : 'Cambiar orden'}</button>}</div>
      <ol className="timeline">{s.stops.map((x, i) => (
        <li key={x.stop.id} className={`${x.stop.visitedAt ? 'done' : ''} ${x.stop.id === nextId ? 'current' : ''}`}>
          {x.need && !sorting && <LegLine tripId={data.trip.id} need={x.need} leg={x.leg} pause={x.pause} />}
          <div className="tl-row"><button type="button" className="tl-check" aria-pressed={!!x.stop.visitedAt} aria-label={`Marcar ${stopName(x.stop, x.place)} como visitado`} onClick={() => void toggleVisited(x.stop)}>{x.stop.visitedAt && <Icon name="check" size={18} />}</button>
            <button type="button" className="tl-main" onClick={() => onOpen(x.stop)}><span className="time">{x.start === null ? '--:--' : `${x.estimated ? '≈ ' : ''}${formatTime(x.start)}`}</span><strong>{stopName(x.stop, x.place)}</strong><small>{STOP_KINDS[x.stop.type].label}{x.stop.minutes !== null && ` · ${formatDuration(x.stop.minutes)}`}{x.stop.notes && ` · ${x.stop.notes}`}</small></button>
            {sorting && <><IconButton icon="up" label="Subir" disabled={i === 0} onClick={() => move(i, -1)} /><IconButton icon="down" label="Bajar" disabled={i === list.length - 1} onClick={() => move(i, 1)} /></>}</div>
        </li>))}</ol>
      {s.closing && <><LegLine tripId={data.trip.id} need={s.closing.need} leg={s.closing.leg} pause={s.closing.pause} /><p><Icon name="moon" size={15} /> {s.closing.place.name}</p></>}
    </section>
  );
}

function Alternatives({ data, stop, onDone, onDraft }: { data: TripData; stop: Stop; onDone: () => void; onDraft: (d: Draft) => void }) {
  const here = data.placeMap.get(stop.placeId ?? '');
  if (!here) return null;
  const used = new Set((data.stops.get(stop.dayId) ?? []).map((s) => s.placeId));
  const group = (ids: string[]) => ids.map((id) => data.categories.get(id)?.group);
  const wanted = group(here.categoryIds);
  const own = data.places.filter((p) => !used.has(p.id) && !p.visitedAt && group(p.categoryIds).some((g) => wanted.includes(g))).map((p) => ({ p, m: straightMeters(here, p) })).sort((a, b) => a.m - b.m).slice(0, 8);
  const swap = async (id: string) => {
    const p = data.placeMap.get(id)!;
    await patch('stop', stop.id, { placeId: id, title: '', type: stopTypeFor(p), minutes: p.visitMinutes ?? stop.minutes });
    toast(`Cambiado por «${p.name}».`, { undo: () => void patch('stop', stop.id, { placeId: stop.placeId, title: stop.title, type: stop.type, minutes: stop.minutes }) });
    onDone();
  };
  return (
    <div className="stack"><h3>De tu viaje, sin visitar</h3>
      {own.length ? <ul className="list">{own.map(({ p, m }) => <li key={p.id}><button type="button" className="list-row" onClick={() => void swap(p.id)}><span><strong>{p.name}</strong><small>{p.openingHours || 'Horarios sin datos'}</small></span><span className="muted nowrap">{formatDistance(m)}</span></button></li>)}</ul> : <p className="muted">No te quedan lugares parecidos fuera de este día.</p>}
      <h3>Otros lugares cercanos</h3><Nearby point={here} onPick={onDraft} /></div>
  );
}

function Money({ data, day }: { data: TripData; day?: Day }) {
  const [v, set] = useState({ concept: '', amount: '', currency: data.trip.currency });
  const total = (list: TripData['expenses']) => {
    const m = new Map<string, number>();
    for (const e of list) m.set(e.currency, (m.get(e.currency) ?? 0) + e.amount);
    return [...m].map(([c, a]) => `${a.toLocaleString('es')} ${c}`).join(' + ') || '0';
  };
  const dayIndex = new Map(data.days.map((d, i) => [d.id, i]));
  return (
    <div className="stack pad"><h2>Gastos</h2>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        const amount = Number(v.amount.replace(',', '.'));
        if (!(amount > 0)) return fail(new Error('Escribe un importe mayor que cero.'));
        await create('expense', { tripId: data.trip.id, dayId: day?.id ?? null, placeId: null, concept: v.concept.trim() || 'Gasto', amount, currency: v.currency.trim().toUpperCase() || data.trip.currency, date: isoDate() });
        set({ ...v, concept: '', amount: '' });
      }}>
        <div className="field"><label htmlFor="g-c">Concepto</label><input id="g-c" value={v.concept} onChange={(e) => set({ ...v, concept: e.target.value })} placeholder="Entrada al museo" /></div>
        <div className="cols"><div className="field"><label htmlFor="g-a">Importe</label><input id="g-a" inputMode="decimal" required value={v.amount} onChange={(e) => set({ ...v, amount: e.target.value })} /></div><div className="field"><label htmlFor="g-m">Moneda</label><input id="g-m" maxLength={5} value={v.currency} onChange={(e) => set({ ...v, currency: e.target.value })} /></div></div>
        <button className="btn primary big"><Icon name="plus" /> Registrar gasto</button>
      </form>
      <dl className="facts"><dt>Este día</dt><dd>{total(data.expenses.filter((e) => e.dayId === day?.id))}</dd><dt>Todo el viaje</dt><dd>{total(data.expenses)}</dd></dl>
      <ul className="list">{data.expenses.map((e) => <li key={e.id}><div className="list-row"><span><strong>{e.concept}</strong><small>{formatDate(e.date)}{e.dayId && dayIndex.has(e.dayId) && ` · Día ${dayIndex.get(e.dayId)! + 1}`}</small></span><span className="nowrap">{e.amount.toLocaleString('es')} {e.currency}</span><IconButton icon="trash" danger label={`Eliminar ${e.concept}`} onClick={() => void deleteWithUndo(null, e.id, 'Gasto eliminado.')} /></div></li>)}</ul>
    </div>
  );
}

function Prepare({ data, days, onClose }: { data: TripData; days: Day[]; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const missing = missingLegs(data, days.map((d) => d.id));
  const [persist, setPersist] = useState<boolean | null>(null);
  useEffect(() => { void navigator.storage?.persisted?.().then(setPersist); }, []);
  const run = async () => {
    setBusy(true);
    setPersist((await navigator.storage?.persist?.()) ?? false);
    await Promise.all(missing.map((n) => calcLeg(data.trip.id, n)));
    setBusy(false);
  };
  return (
    <Modal title="Usar sin internet" onClose={onClose}><div className="stack">
      <h3>Ya disponible en este dispositivo</h3>
      <ul className="ticks"><li>Itinerarios, horarios y avisos</li><li>Fichas, direcciones, coordenadas y notas de {data.places.length} lugares</li><li>{data.photos.length} fotos propias, una vez sincronizadas</li><li>{missing.length ? `Traslados, excepto ${missing.length} sin calcular` : 'Todos los traslados'}</li><li>Las zonas del mapa que ya hayas mirado con internet</li></ul>
      <h3>Necesita internet</h3>
      <ul className="plain"><li>Buscar lugares nuevos o cercanos</li><li>Calcular rutas nuevas y el tiempo desde tu ubicación</li><li>Datos de Google y sincronización con Drive</li></ul>
      <p className="note">Para la navegación, descarga también la zona desde la app de Google Maps: Perfil → Mapas sin conexión.</p>
      {persist === false && <p className="muted">El navegador podría borrar los datos si falta espacio. Instalar la aplicación en la pantalla de inicio reduce ese riesgo.</p>}
      {(!!missing.length || persist === false) && <button type="button" className="btn primary big" disabled={busy || !navigator.onLine} onClick={() => void run()}>{busy ? `Calculando, faltan ${missing.length}…` : missing.length ? 'Calcular los traslados que faltan' : 'Proteger los datos guardados'}</button>}
    </div></Modal>
  );
}
