import { useTrip, DAY_COLORS, dayTitle, MODES, stopName } from './data';
import { transitLines } from './planner/StepList';
import { formatDate, formatDistance, formatDuration, formatTime } from '../domain/format';
import { Empty } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { DayFooter } from './planner/DayBoard';

export function Print({ tripId, itineraryId, dayId }: { tripId: string; itineraryId: string; dayId?: string }) {
  const data = useTrip(tripId);
  if (data === undefined) return null;
  if (!data) return <Empty icon="route" title="El viaje no existe" />;
  const days = data.days.filter((d) => d.itineraryId === itineraryId);
  const place = (id: string | null) => data.placeMap.get(id ?? '');
  return (
    <div className="print">
      <div className="no-print row"><button type="button" className="btn" onClick={() => history.back()}><Icon name="chevLeft" /> Volver</button><button type="button" className="btn primary" onClick={() => window.print()}><Icon name="print" /> Imprimir o guardar como PDF</button></div>
      <h1>{data.trip.name}</h1>
      <p>{[data.itineraries.find((i) => i.id === itineraryId)?.name, data.trip.description].filter(Boolean).join(' · ')}</p>
      {days.map((d, i) => (dayId && d.id !== dayId ? null : (
        <section key={d.id}><h2 style={{ borderColor: DAY_COLORS[i % DAY_COLORS.length] }}>{dayTitle(d, i)} <small>{formatDate(d.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</small></h2>
          {d.description && <p>{d.description}</p>}
          <table><tbody>{data.schedules.get(d.id)!.stops.map((x) => (
            <tr key={x.stop.id}><td className="p-time">{x.start === null ? '' : `${x.estimated ? '≈ ' : ''}${formatTime(x.start)}`}</td><td>
              {x.need && <small className="p-leg">{MODES[x.need.mode].label}: {x.leg ? [formatDuration(x.leg.seconds / 60), x.leg.meters > 0 && formatDistance(x.leg.meters)].filter(Boolean).join(', ') : 'traslado sin datos'}{x.pause > 0 && ` + ${formatDuration(x.pause)} en vistas`}</small>}
              {x.leg?.transit && transitLines(x.leg.transit, d.date).map((l, k) => <small key={k}>{l}</small>)}
              {x.plan && [...x.plan.nodes, ...x.plan.highlights].filter((n) => n.name).map((n) => <small key={n.id}>En la ruta: {n.name}</small>)}
              <strong>{stopName(x.stop, x.place)}</strong>{x.stop.minutes !== null && ` (${formatDuration(x.stop.minutes)})`}
              {x.place && <small>{[x.place.address, x.place.city].filter(Boolean).join(', ')} · {x.place.lat.toFixed(5)}, {x.place.lng.toFixed(5)}</small>}
              {x.place?.openingHours && <small>Horarios: {x.place.openingHours}</small>}{x.place?.price && <small>Entrada: {x.place.price}</small>}
              {x.place?.description && <p>{x.place.description}</p>}
              {x.stop.notes && <p>{x.stop.notes}</p>}{x.place?.notes && <p>{x.place.notes}</p>}</td></tr>))}</tbody></table>
          {place(d.lodgingPlaceId) && <p><strong>Alojamiento:</strong> {place(d.lodgingPlaceId)!.name}. {place(d.lodgingPlaceId)!.address}</p>}
          {d.notes && <p>{d.notes}</p>}
          <DayFooter data={data} day={d} /></section>)))}
      <p className="hint">≈ hora calculada. Distancias y tiempos estimados con © OpenStreetMap, sin tráfico. Transporte público según Transitous; confirma los horarios con el operador.</p>
    </div>
  );
}
