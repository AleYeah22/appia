import { useRef, type ReactNode } from 'react';
import { formatTime, parseTime, readTime, toClock } from '../domain/format';
import { Field } from './kit';
import { Icon } from './Icon';
import { useHour12 } from './prefs';

/** Hora según el formato elegido en Ajustes. El selector del navegador impondría el suyo. */
export function TimeField({ label, value, onSave, hint }: { label: string; value: string; onSave: (v: string) => void; hint?: ReactNode }) {
  const h12 = useHour12();
  const min = parseTime(value);
  const pm = min !== null && min >= 720;
  const text = min === null ? '' : formatTime(min).replace(/ [AP]M$/, '');
  return (
    <div className="time-field">
      <Field label={label} value={text} placeholder={h12 ? '9:30' : '09:30'} hint={hint} onSave={(v) => {
        if (!v.trim()) return onSave('');
        const m = readTime(v, pm);
        if (m !== null) onSave(toClock(m));
      }} />
      {h12 && <button type="button" className="btn ampm" disabled={min === null} aria-label={`${label}: ${pm ? 'PM' : 'AM'}, cambiar`} onClick={() => onSave(toClock((min! + 720) % 1440))}>{pm ? 'PM' : 'AM'}</button>}
    </div>
  );
}
/** Duración en horas y minutos. Escribir 90 minutos se convierte en 1 h 30 min. */
export function DurationField({ label, value, onSave, hint }: { label: string; value: number | null; onSave: (v: number | null) => void; hint?: ReactNode }) {
  // Guarda lo último enviado: horas y minutos se pueden escribir seguidos antes de que se refresque la pantalla.
  const last = useRef(value), seen = useRef(value);
  if (seen.current !== value) { seen.current = value; last.current = value; }
  const save = (h: number, m: number) => { const t = Math.max(0, Math.round(h * 60 + m)); last.current = t || null; onSave(t || null); };
  const num = (v: string) => Number(v.replace(',', '.')) || 0;
  const h = value === null ? '' : String(Math.floor(value / 60)), m = value === null ? '' : String(value % 60);
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="label">{label}</span>
      <div className="duration">
        <Field hideLabel label={`${label}: horas`} type="number" min={0} value={h} placeholder="0" onSave={(v) => save(num(v), (last.current ?? 0) % 60)} /><span>h</span>
        <Field hideLabel label={`${label}: minutos`} type="number" min={0} value={m} placeholder="0" onSave={(v) => save(Math.floor((last.current ?? 0) / 60), num(v))} /><span>min</span>
      </div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
export function IconChoice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, { label: string; icon: string }>; onChange: (v: T) => void }) {
  return (
    <div className="field" role="radiogroup" aria-label={label}>
      <span className="label">{label}: {options[value].label}</span>
      <div className="icon-choice">{(Object.keys(options) as T[]).map((k) => (
        <button type="button" role="radio" key={k} aria-checked={k === value} aria-label={options[k].label} title={options[k].label} onClick={() => onChange(k)}><Icon name={options[k].icon} size={20} /></button>))}</div>
    </div>
  );
}
