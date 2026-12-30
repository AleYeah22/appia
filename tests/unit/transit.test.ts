import { describe, expect, it } from 'vitest';
import { NoTransit, readTrips, sampleDate, toUtc } from '../../src/services/transit';
import { buildSchedule, isStale, legId, pointKey } from '../../src/domain/schedule';
import { dayTotals } from '../../src/domain/stats';
import { makeFile, parseFile } from '../../src/export/file';
import type { Leg } from '../../src/domain/types';
import { day, leg, place, stop } from './helpers';

const utc = Date.parse('2027-01-12T13:00:00Z'), iso = (m: number) => new Date(utc + m * 60000).toISOString();
const end = { name: 'X', lat: 41.9, lon: 12.5 };
const trip = (s: number, e: number, mode = 'BUS', x = {}) => ({ startTime: iso(s), endTime: iso(e), duration: (e - s) * 60, legs: [{ mode, from: end, to: { ...end, lat: 41.91 }, startTime: iso(s), endTime: iso(e), ...x }] });

describe('horarios de transporte público', () => {
  it('elige el que antes llega, cuenta la espera y descarta lo cancelado', () => {
    const r = readTrips({ itineraries: [trip(5, 60), trip(20, 45), trip(1, 10, 'BUS', { cancelled: true })] }, utc, 600, false);
    expect(r.seconds).toBe(45 * 60);
    expect(r.steps[0]).toMatchObject({ start: 620, end: 645, line: '' });
    expect(r.meters).toBeGreaterThan(1000);
  });
  it('para llegar a una hora elige la salida más tardía que llega a tiempo', () => {
    const r = readTrips({ itineraries: [trip(-60, -20), trip(-40, -5), trip(-20, 5)] }, utc, 600, true);
    expect(r.steps[0]).toMatchObject({ start: 560, end: 595 });
    expect(r.seconds).toBe(35 * 60);
  });
  it('sin transporte no inventa un viaje', () => {
    expect(() => readTrips({ itineraries: [], direct: [] }, utc, 600, false)).toThrow(NoTransit);
    expect(() => readTrips({ itineraries: [], direct: [trip(0, 12, 'WALK')] }, utc, 600, false)).toThrow('A pie son unos 12 min');
  });
  it('convierte la hora local, también en horario de verano', () => {
    expect(new Date(toUtc('2027-01-12', 600, 'Europe/Rome')).toISOString()).toBe('2027-01-12T09:00:00.000Z');
    expect(new Date(toUtc('2027-07-12', 600, 'Europe/Rome')).toISOString()).toBe('2027-07-12T08:00:00.000Z');
    expect(new Date(toUtc('2027-01-12', 1500, 'America/Argentina/Jujuy')).toISOString()).toBe('2027-01-13T04:00:00.000Z');
  });
  it('la fecha de referencia cae el mismo día de la semana', () => {
    expect(sampleDate('2027-07-13', '2026-12-30')).toBe('2027-01-05');
    expect(sampleDate('2027-07-14', '2026-12-30')).toBe('2027-01-06');
  });
});
describe('itinerario en transporte público', () => {
  const A = place('A', -24.78, -65.41), B = place('B', -23.57, -65.39), places = new Map([['A', A], ['B', B]]);
  const base = legId('T', 'transit', A, B), id = `${base}|@2027-01-11`, mode = 'transit' as const;
  const saved = (min: number): Leg => ({ ...leg(id, 45), mode, source: 'transitous', transit: { min, arrive: false, date: '2027-01-11', shift: 0, steps: [{ mode: 'BUS', line: '7', headsign: '', from: 'a', to: 'b', start: min + 5, end: min + 45 }] } });
  it('sale al terminar la actividad anterior y detecta horarios viejos', () => {
    const route = { from: pointKey(A), nodes: [{ id: 'n', lat: -24, lng: -65.4, type: 'view' as const, name: '', minutes: 15 }], highlights: [] };
    const stops = [stop('1', 'A', '09:00', 60), stop('2', 'B', '', 30, { mode, route })];
    const x = buildSchedule(day(), stops, places, new Map([[id, saved(600)]])).stops[1];
    expect(x).toMatchObject({ start: 645, pause: 0, need: { id, via: [], when: { min: 600, arrive: false } } });
    expect([isStale(x.need!, saved(600)), isStale(x.need!, saved(540))]).toEqual([false, true]);
    expect(dayTotals(day(), stops, places, new Map([[id, saved(600)]]))).toMatchObject({ transitSeconds: 2700, otherSeconds: 0, driveSeconds: 0 });
  });
  it('desde el alojamiento busca llegar a la hora fijada; sin horas no busca', () => {
    const need = (time: string) => buildSchedule(day({ startPlaceId: 'A' }), [stop('2', 'B', time, 30, { mode })], places, new Map()).stops[0].need;
    expect(need('09:00')?.when).toEqual({ date: '2027-01-11', min: 540, arrive: true });
    expect(need('')?.when).toBeUndefined();
    const open = buildSchedule(day(), [stop('1', 'A', '09:00', null), stop('2', 'B', '', 30, { mode })], places, new Map());
    expect(open.stops[1].need?.when).toBeUndefined();
  });
  it('el mismo trayecto dos veces al día no comparte horario, y lo escrito a mano vale para cualquier fecha', () => {
    const s = buildSchedule(day(), ['A', 'B', 'A', 'B'].map((p, i) => stop(String(i), p, '', 10, { mode })), places, new Map([[base, { ...leg(base, 20), mode, source: 'manual' as const }]]));
    expect(s.stops[1].need!.id).not.toBe(s.stops[3].need!.id);
    expect([s.stops[1].leg?.seconds, s.stops[3].leg?.seconds]).toEqual([1200, 1200]);
  });
  it('el archivo admite horarios y rechaza los dañados', () => {
    const ok = saved(600);
    expect(parseFile(JSON.stringify(makeFile([ok]))).entities).toEqual([ok]);
    expect(() => parseFile(JSON.stringify(makeFile([{ ...ok, transit: { ...ok.transit!, steps: [] } }])))).toThrow('no se pueden leer');
    expect(() => parseFile(JSON.stringify(makeFile([{ ...ok, mode: 'teletransporte' as never }])))).toThrow('no se pueden leer');
  });
});
