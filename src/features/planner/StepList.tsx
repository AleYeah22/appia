import type { Transit, TransitStep } from '../../domain/types';
import { formatDate, formatDuration, formatTime } from '../../domain/format';

const VEHICLE: Record<string, string> = {
  BUS: 'Bus', COACH: 'Bus de larga distancia', TRAM: 'Tranvía', SUBWAY: 'Metro', FERRY: 'Ferry', FUNICULAR: 'Funicular', AERIAL_LIFT: 'Teleférico', CABLE_CAR: 'Teleférico', AIRPLANE: 'Avión',
};
const vehicle = (s: TransitStep) => [VEHICLE[s.mode] ?? (/RAIL|SUBURBAN|METRO/.test(s.mode) ? 'Tren' : 'Transporte'), s.line].filter(Boolean).join(' ');
export const stepText = (s: TransitStep) => (s.mode === 'WALK' ? `A pie, ${formatDuration(s.end - s.start)}`
  : `${formatTime(s.start)} ${vehicle(s)}${s.headsign && ` hacia ${s.headsign}`}: de ${s.from} a ${s.to}, llega ${formatTime(s.end)}`);
const notes = (t: Transit, date: string) => [
  t.date !== date && `Horario de referencia, del ${formatDate(t.date)}. ${date ? 'No hay datos de tu fecha.' : 'El día no tiene fecha.'}`,
  t.shift !== 0 && `Horas del lugar de salida. En el destino el reloj va ${formatDuration(Math.abs(t.shift))} ${t.shift > 0 ? 'adelantado' : 'atrasado'}.`,
].filter((x) => x !== false);
const walks = (t: Transit) => t.steps.filter((s) => s.mode !== 'WALK' || s.end > s.start);
export const transitLines = (t: Transit, date: string) => [...walks(t).map(stepText), ...notes(t, date)];

export function StepList({ t, date }: { t: Transit; date: string }) {
  const rides = t.steps.filter((s) => s.mode !== 'WALK');
  return (
    <><details className="steps-box"><summary>{formatTime(rides[0].start)} · {rides.map(vehicle).join(' › ')}</summary>
      <ol className="steps">{walks(t).map((s, i) => <li key={i}>{stepText(s)}</li>)}</ol>
    </details>{notes(t, date).map((n) => <p key={n} className="leg-note">{n}</p>)}</>
  );
}
