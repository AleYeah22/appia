import { useState } from 'react';
import { closestCenter, DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { orderAt, patch } from '../../db/db';
import type { Day, Stop, TravelMode } from '../../domain/types';
import { isStale, type LegNeed, type Notice, type ScheduledStop } from '../../domain/schedule';
import { formatDate, formatDistance, formatDuration, formatTime } from '../../domain/format';
import { samePoint, type Point } from '../../domain/geo';
import { dayTotals } from '../../domain/stats';
import { dayLinks, transitLink } from '../../export/exports';
import { fail, IconButton, Modal, toast } from '../../ui/kit';
import { DurationField } from '../../ui/fields';
import { Icon } from '../../ui/Icon';
import { addDay, addStop, calcLeg, DAY_COLORS, dayTitle, MODES, refreshLeg, setManualLeg, STOP_KINDS, stopName, useLegStatus, type TripData } from '../data';
import type { Leg } from '../../domain/types';
import { StepList } from './StepList';

/** Inserta la parada en la posición donde se soltó, en el mismo día o en otro. */
export async function dropStop(data: TripData, activeId: string, overId: string) {
  const all = [...data.stops.values()].flat();
  const active = all.find((s) => s.id === activeId);
  if (!active || activeId === overId) return;
  const over = all.find((s) => s.id === overId);
  const dayId = over?.dayId ?? overId;
  const full = data.stops.get(dayId);
  if (!full) return;
  const list = full.filter((s) => s.id !== activeId);
  let index = list.length;
  if (over) {
    index = list.findIndex((s) => s.id === overId);
    if (active.dayId === dayId && full.findIndex((s) => s.id === activeId) < full.findIndex((s) => s.id === overId)) index++;
  }
  await patch('stop', activeId, { dayId, order: orderAt(list, index) });
  const { dayId: oldDay, order: oldOrder } = active;
  toast(oldDay === dayId ? 'Orden actualizado.' : 'Actividad cambiada de día.', { undo: () => void patch('stop', activeId, { dayId: oldDay, order: oldOrder }) });
}
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  if (!hits.length) return closestCenter(args);
  // Dentro de un día, lo que interesa es la actividad más próxima, no el contenedor.
  const inner = hits.filter((h) => args.droppableContainers.find((c) => c.id === h.id)?.data.current?.sortable);
  return inner.length ? inner : hits;
};

interface Shared { data: TripData; onLeg?: (id: string) => void; onStop: (s: Stop) => void; onDay: (d: Day) => void; selected?: string }
export function DayBoard({ data, days, itineraryId, layout, dayFilter, onFilter, onStop, onDay, onLeg, selected }: Shared & {
  days: Day[]; itineraryId: string; layout: 'list' | 'columns'; dayFilter: string; onFilter: (id: string) => void;
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const [drag, setDrag] = useState<string | null>(null);
  const dragged = drag ? [...data.stops.values()].flat().find((s) => s.id === drag) : undefined;
  return (
    <DndContext sensors={sensors} collisionDetection={collide} onDragStart={(e) => setDrag(String(e.active.id))} onDragCancel={() => setDrag(null)}
      onDragEnd={(e: DragEndEvent) => { setDrag(null); if (e.over) dropStop(data, String(e.active.id), String(e.over.id)).catch(fail); }}>
      <div className={`days days-${layout}`}>
        {days.map((d, i) => <DayColumn key={d.id} {...{ data, onStop, onDay, onLeg, selected }} day={d} index={i} focused={dayFilter === d.id} onFocus={() => onFilter(dayFilter === d.id ? 'all' : d.id)} />)}
        <button type="button" className="btn add-day" onClick={() => void addDay(data.trip.id, itineraryId, days)}><Icon name="plus" /> Agregar día</button>
      </div>
      <DragOverlay>{dragged && <div className="stop dragging"><Icon name="grip" /><strong>{stopName(dragged, data.placeMap.get(dragged.placeId ?? ''))}</strong></div>}</DragOverlay>
    </DndContext>
  );
}
function DayColumn({ data, day, index, focused, onFocus, onStop, onDay, onLeg, selected }: Shared & { day: Day; index: number; focused: boolean; onFocus: () => void }) {
  const stops = data.stops.get(day.id)!;
  const s = data.schedules.get(day.id)!;
  const notices = data.notices.get(day.id)!;
  const { setNodeRef, isOver } = useDroppable({ id: day.id });
  const color = DAY_COLORS[index % DAY_COLORS.length];
  return (
    <section className={`day ${isOver ? 'over' : ''} ${focused ? 'focused' : ''}`} ref={setNodeRef} style={{ '--day': color } as never} aria-label={dayTitle(day, index)}>
      <header>
        <button type="button" className="day-title" onClick={() => onDay(day)}><i className="day-dot">{index + 1}</i><span><strong>{day.name || `Día ${index + 1}`}</strong><small>{formatDate(day.date) || 'Sin fecha'}</small></span></button>
        <IconButton icon={focused ? 'eye' : 'map'} label={focused ? 'Mostrar todos los días' : 'Ver solo este día en el mapa'} active={focused} onClick={onFocus} />
      </header>
      <SortableContext items={stops.map((x) => x.id)} strategy={verticalListSortingStrategy}>
        <ol className="stops">
          {s.stops.map((x) => <StopRow key={x.stop.id} x={x} tripId={data.trip.id} notices={notices.filter((n) => n.stopId === x.stop.id)} selected={selected === x.stop.id} onClick={() => onStop(x.stop)} onLeg={onLeg && (() => onLeg(x.stop.id))} />)}
        </ol>
      </SortableContext>
      {!stops.length && <p className="muted pad">Sin actividades. Agrega un lugar desde su ficha o crea una actividad.</p>}
      {s.closing && <div className="closing"><LegLine tripId={data.trip.id} need={s.closing.need} leg={s.closing.leg} pause={s.closing.pause} onEdit={onLeg && (() => onLeg(`closing:${day.id}`))} /><p className="muted"><Icon name="moon" size={14} /> {s.closing.place.name}{s.closing.arrive !== null && `, llegada ≈ ${formatTime(s.closing.arrive)}`}</p></div>}
      {notices.filter((n) => !n.stopId).map((n) => <p key={n.text} className={`notice ${n.level}`}><Icon name="warn" size={15} /> {n.text}</p>)}
      <DayFooter data={data} day={day} />
      <button type="button" className="link" onClick={() => void addStop(data, day.id, { type: 'other', title: 'Nueva actividad' }).then(onStop)}><Icon name="plus" size={15} /> Actividad sin lugar</button>
    </section>
  );
}
export function DayFooter({ data, day }: { data: TripData; day: Day }) {
  const t = dayTotals(day, data.stops.get(day.id)!, data.placeMap, data.legs);
  const links = linksFor(data, day);
  if (!t.meters && !t.missing) return null;
  return (
    <p className="day-foot">
      {!!t.meters && <span>{formatDistance(t.meters)}</span>}
      {!!t.driveSeconds && <span>{formatDuration(t.driveSeconds / 60)} de conducción</span>}
      {!!t.otherSeconds && <span>{formatDuration(t.otherSeconds / 60)} a pie o en bici</span>}
      {!!t.transitSeconds && <span>{formatDuration(t.transitSeconds / 60)} en transporte público</span>}
      {!!t.pause && <span>{formatDuration(t.pause)} en vistas</span>}
      {!!t.missing && <span>{t.missing} {t.missing === 1 ? 'tramo' : 'tramos'} sin datos</span>}
      {links.map((l, i) => <a key={l} href={l} target="_blank" rel="noreferrer">Ruta en Google Maps{links.length > 1 ? ` ${i + 1}` : ''}</a>)}
    </p>
  );
}
export function linksFor(data: TripData, day: Day, max?: number): string[] {
  const s = data.schedules.get(day.id)!;
  const start = data.placeMap.get(day.startPlaceId ?? '');
  // Google no admite paradas intermedias en transporte público: esos traslados llevan su propio enlace.
  const runs: { mode?: TravelMode; pts: Point[] }[] = [{ pts: start ? [start] : [] }];
  for (const x of [...s.stops, s.closing]) {
    if (!x?.place) continue;
    if (x.need?.mode === 'transit') runs.push({ pts: [x.place] });
    else { const r = runs[runs.length - 1]; r.mode ??= x.need?.mode; r.pts.push(...(x.need?.via ?? []), x.place); }
  }
  return runs.flatMap((r) => dayLinks(r.pts.filter((p, i) => !i || !samePoint(p, r.pts[i - 1])), r.mode ?? 'car', max));
}

export function LegLine({ tripId, need, leg, pause = 0, onEdit }: { tripId: string; need: LegNeed; leg?: Leg; pause?: number; onEdit?: () => void }) {
  const st = useLegStatus();
  const [manual, setManual] = useState(false);
  const failure = st.failure(need.id), transit = need.mode === 'transit', stale = isStale(need, leg);
  const source = leg?.source === 'manual' ? 'Dato ingresado a mano' : transit ? 'Según los horarios publicados (Transitous). Incluye la espera.' : 'Estimación de OpenStreetMap (OSRM), sin tráfico';
  return (
    <div className="leg"><Icon name={MODES[need.mode].icon} size={14} />
      {leg ? <span title={source}>{formatDuration(leg.seconds / 60)}{leg.meters > 0 && ` · ${formatDistance(leg.meters)}`}{leg.source === 'manual' && ' (a mano)'}</span>
        : st.busy(need.id) ? <span>Calculando…</span>
          : <><span>{failure ?? (transit && !need.when ? 'Para buscar horarios, pon hora y duración a la actividad anterior, o la hora de inicio de esta' : 'Traslado sin calcular')}</span>{(!transit || need.when) && <button type="button" className="link" onClick={() => void calcLeg(tripId, need)}>{failure ? 'Reintentar' : 'Calcular'}</button>}<button type="button" className="link" onClick={() => setManual(true)}>Ingresar a mano</button></>}
      {pause > 0 && <span className="view-tag"><Icon name="camera" size={13} /> +{formatDuration(pause)}</span>}
      {transit && <a href={transitLink(need.from, need.to)} target="_blank" rel="noreferrer">Google Maps</a>}
      {onEdit && <button type="button" className="link" onClick={onEdit}>{transit ? 'Ver ruta' : 'Editar ruta'}</button>}
      {leg?.transit && <StepList t={leg.transit} date={need.when?.date ?? ''} />}
      {leg && stale && <p className="leg-note"><Icon name="warn" size={13} /> Se buscó para {leg.transit!.arrive ? 'llegar' : 'salir'} a las {formatTime(leg.transit!.min)}. {st.busy(need.id) ? 'Actualizando…' : <>{failure && `${failure} `}<button type="button" className="link" onClick={() => refreshLeg(tripId, need)}>Actualizar</button></>}</p>}
      {transit && leg?.source === 'manual' && need.when && <button type="button" className="link" disabled={st.busy(need.id)} onClick={() => void calcLeg(tripId, need)}>{st.busy(need.id) ? 'Buscando…' : 'Buscar horarios'}</button>}
      {manual && <ManualLeg optional={transit} onClose={() => setManual(false)} onSave={(km, min) => { void setManualLeg(tripId, need, km, min); setManual(false); }} />}
    </div>
  );
}
function ManualLeg({ optional, onClose, onSave }: { optional: boolean; onClose: () => void; onSave: (km: number, min: number) => void }) {
  const [km, setKm] = useState(''), [min, setMin] = useState<number | null>(null);
  return (
    <Modal title="Traslado a mano" onClose={onClose}><form className="stack" onSubmit={(e) => { e.preventDefault(); if (min) onSave(+km, min); }}>
      <div className="cols"><div className="field"><label htmlFor="m-km">Kilómetros{optional && ' (opcional)'}</label><input id="m-km" type="number" min="0" step="0.1" required={!optional} value={km} onChange={(e) => setKm(e.target.value)} /></div>
        <DurationField label="Tiempo" value={min} onSave={setMin} /></div>
      <footer><button className="btn primary">Guardar</button></footer></form></Modal>
  );
}
function StopRow({ x, tripId, notices, selected, onClick, onLeg }: { x: ScheduledStop; tripId: string; notices: Notice[]; selected: boolean; onClick: () => void; onLeg?: () => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: x.stop.id });
  const name = stopName(x.stop, x.place);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.35 : 1 }} data-testid="stop">
      {x.need && <LegLine tripId={tripId} need={x.need} leg={x.leg} pause={x.pause} onEdit={onLeg} />}
      <div className={`stop ${selected ? 'selected' : ''} ${x.stop.visitedAt ? 'done' : ''}`}>
        <button type="button" className="grip" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Mover ${name}`}><Icon name="grip" size={16} /></button>
        <button type="button" className="stop-main" onClick={onClick}>
          <span className={`time ${x.estimated ? 'est' : ''}`}>{x.start === null ? '--:--' : `${x.estimated ? '≈ ' : ''}${formatTime(x.start)}`}</span>
          <span className="stop-name"><strong>{name}</strong><small>{x.stop.type !== 'visit' && <>{STOP_KINDS[x.stop.type].label} · </>}{x.stop.minutes === null ? 'Sin duración' : formatDuration(x.stop.minutes)}</small></span>
          {x.stop.visitedAt && <Icon name="check" size={16} />}
        </button>
      </div>
      {notices.map((n) => <p key={n.text} className={`notice ${n.level}`}><Icon name="warn" size={15} /> {n.text}</p>)}
    </li>
  );
}
