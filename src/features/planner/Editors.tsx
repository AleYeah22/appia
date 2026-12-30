import { patch, put } from '../../db/db';
import type { Day, Stop } from '../../domain/types';
import { useRef } from 'react';
import { ask, Field, Select, toast } from '../../ui/kit';
import { DurationField, IconChoice, TimeField } from '../../ui/fields';
import { addDays, formatDate } from '../../domain/format';
import { Icon } from '../../ui/Icon';
import { deleteWithUndo, MODES, STOP_KINDS, stopName, toggleVisited, type TripData } from '../data';
import { DayFooter } from './DayBoard';

export function StopEditor({ stop: s, data, days, onPlace, onLeg }: { stop: Stop; data: TripData; days: Day[]; onPlace?: (id: string) => void; onLeg?: (id: string) => void }) {
  const save = (x: Partial<Stop>) => void patch('stop', s.id, x);
  const place = data.placeMap.get(s.placeId ?? '');
  return (
    <div className="card-body">
      <Field label="Título" value={s.title} placeholder={place?.name ?? STOP_KINDS[s.type].label} onSave={(title) => save({ title })} />
      {place && <Field label="Descripción" multiline value={place.description} placeholder="Sin datos" onSave={(description) => void patch('place', place.id, { description, sources: { ...place.sources, description: { trust: 'personal' } } })} />}
      <div className="cols">
        <TimeField label="Hora de inicio" value={s.time} onSave={(time) => save({ time })} hint={s.time ? <button type="button" className="link" onClick={() => save({ time: '' })}>Calcular según lo anterior</button> : 'Se calcula según lo anterior'} />
        <DurationField label="Duración" value={s.minutes} onSave={(minutes) => save({ minutes })} />
      </div>
      <Field label="Comentarios" multiline value={s.notes} onSave={(notes) => save({ notes })} />
      <IconChoice label="Tipo" value={s.type} options={STOP_KINDS} onChange={(type) => save({ type })} />
      <IconChoice label="Cómo llego" value={s.mode} options={MODES} onChange={(mode) => save({ mode })} />
      {onLeg && data.schedules.get(s.dayId)?.stops.find((x) => x.stop.id === s.id)?.need && <button type="button" className="btn" onClick={() => onLeg(s.id)}><Icon name="route" /> Editar la ruta hasta aquí</button>}
      <Select label="Lugar" value={place ? s.placeId! : ''} onChange={(v) => save({ placeId: v || null })}><option value="">Sin lugar</option>{data.places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>
      <Select label="Día" value={s.dayId} onChange={(v) => save({ dayId: v })}>{days.map((d, i) => <option key={d.id} value={d.id}>Día {i + 1}{d.name && ` · ${d.name}`}</option>)}</Select>
      <div className="row">
        {place && onPlace && <button type="button" className="btn" onClick={() => onPlace(place.id)}><Icon name="info" /> Ficha del lugar</button>}
        <button type="button" className={`btn ${s.visitedAt ? 'on' : ''}`} aria-pressed={!!s.visitedAt} onClick={() => void toggleVisited(s)}><Icon name="check" /> {s.visitedAt ? 'Visitado' : 'Marcar visitado'}</button>
        <button type="button" className="btn danger" onClick={() => void deleteWithUndo(s.tripId, s.id, `Se quitó «${stopName(s, place)}» del día.`)}><Icon name="trash" /> Quitar del día</button>
      </div>
    </div>
  );
}

export function DayEditor({ day: d, days, data, onPrint }: { day: Day; days: Day[]; data: TripData; onPrint: () => void }) {
  const save = (x: Partial<Day>) => void patch('day', d.id, x);
  const stops = data.stops.get(d.id)!;
  const asked = useRef('');
  /** Al fechar el primer día, ofrece numerar los demás a continuación. */
  const saveDate = async (date: string) => {
    save({ date });
    // Mientras se teclea el año, el navegador entrega fechas como 0002-01-20.
    if (days[0]?.id !== d.id || days.length < 2 || date < '1900' || asked.current === date) return;
    asked.current = date;
    const rest = days.slice(1), last = addDays(date, days.length - 1);
    if (rest.every((x, i) => x.date === addDays(date, i + 1))) return;
    const has = rest.some((x) => x.date);
    if (!(await ask('¿Poner fecha a los demás días?', `El día 2 sería el ${formatDate(addDays(date, 1))} y el último, el ${formatDate(last)}.${has ? ' Se reemplazan las fechas que ya tengan.' : ''}`, 'Poner fechas'))) return;
    const trip = data.trip;
    await put([...rest.map((x, i) => ({ ...x, date: addDays(date, i + 1) })), { ...trip, startDate: date, endDate: last }]);
    toast('Fechas actualizadas.', { undo: () => void put([...rest, trip]) });
  };
  const lodgings = data.places.filter((p) => p.categoryIds.some((c) => data.categories.get(c)?.group === 'lodging'));
  const others = data.places.filter((p) => !lodgings.includes(p));
  const pick = (label: string, key: 'startPlaceId' | 'endPlaceId' | 'lodgingPlaceId', none: string) => (
    <Select label={label} value={d[key] && data.placeMap.has(d[key]!) ? d[key]! : ''} onChange={(v) => save({ [key]: v || null })}>
      <option value="">{none}</option>
      {!!lodgings.length && <optgroup label="Alojamientos">{lodgings.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
      <optgroup label="Otros lugares">{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
    </Select>
  );
  return (
    <div className="card-body">
      <div className="cols"><Field label="Nombre del día" value={d.name} placeholder="Tafí del Valle" onSave={(name) => save({ name })} /><Field label="Fecha" type="date" value={d.date} onSave={(date) => void saveDate(date)} /></div>
      <Field label="Descripción" multiline value={d.description} onSave={(description) => save({ description })} />
      {pick('Lugar de inicio', 'startPlaceId', 'La primera actividad')}
      {pick('Alojamiento previsto', 'lodgingPlaceId', 'Sin definir')}
      {pick('Lugar de finalización', 'endPlaceId', 'El alojamiento, si lo hay')}
      <Field label="Observaciones" multiline value={d.notes} onSave={(notes) => save({ notes })} />
      <DayFooter data={data} day={d} />
      <div className="row">
        <button type="button" className="btn" disabled={stops.filter((s) => s.time).length < 2} onClick={async () => {
          if (!(await ask('¿Recalcular horarios?', 'Se conserva la hora de la primera actividad. Las demás se calcularán según la duración y los traslados.', 'Recalcular'))) return;
          const before = stops.slice(1).filter((s) => s.time);
          await put(before.map((s) => ({ ...s, time: '' })));
          toast('Horarios recalculados.', { undo: () => { for (const s of before) void patch('stop', s.id, { time: s.time }); } });
        }}><Icon name="clock" /> Recalcular horarios</button>
        <button type="button" className="btn" onClick={onPrint}><Icon name="print" /> Imprimir o PDF</button>
        <button type="button" className="btn danger" onClick={() => void deleteWithUndo(d.tripId, d.id, 'Día eliminado. Sus lugares siguen en el viaje.')}><Icon name="trash" /> Eliminar día</button>
      </div>
    </div>
  );
}
