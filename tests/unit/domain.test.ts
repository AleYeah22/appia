import { describe, expect, it } from 'vitest';
import { buildSchedule, findNotices, legId, pointKey } from '../../src/domain/schedule';
import { decodePolyline, encodePolyline, locate, simplify, sliceLine } from '../../src/domain/geo';
import { ago, formatTime, parseTime, readTime, safeUrl, setHour12 } from '../../src/domain/format';
import { dayTotals } from '../../src/domain/stats';
import { loadOpenCheck } from '../../src/services/openingHours';
import { describeSync, type SyncState } from '../../src/sync/status';
import { day, leg, place, stop } from './helpers';

const A = place('A', -24.78, -65.41), B = place('B', -23.57, -65.39);
const places = new Map([['A', A], ['B', B]]);
const ab = legId('T', 'car', A, B);

describe('horarios', () => {
  it('deduce la llegada con el tramo y no la inventa sin él', () => {
    const stops = [stop('1', 'A', '09:00', 60), stop('2', 'B', '', 30)];
    const s = buildSchedule(day(), stops, places, new Map([[ab, leg(ab, 90)]]));
    expect(s.stops[1]).toMatchObject({ start: 690, end: 720, estimated: true });
    const none = buildSchedule(day(), stops, places, new Map());
    expect(none.stops[1].start).toBeNull();
    expect(none.stops[1].need?.id).toBe(ab);
    expect(dayTotals(day(), stops, places, new Map()).missing).toBe(1);
  });
  it('detecta superposición, traslado imposible y traslado largo', () => {
    const legs = new Map([[ab, leg(ab, 160)]]);
    const run = (t: string) => findNotices(day(), buildSchedule(day(), [stop('1', 'A', '09:00', 60), stop('2', 'B', t, 30)], places, legs)).map((n) => n.text).join('|');
    expect(run('09:30')).toContain('termina a las 10:00');
    expect(run('11:00')).toContain('llegarías a las 12:40');
    expect(run('12:40')).toBe('Traslado largo: 2 h 40 min.');
  });
  it('una actividad sin lugar no rompe el tramo entre lugares', () => {
    const s = buildSchedule(day(), [stop('1', 'A', '09:00', 60), stop('x', null, '', 60), stop('2', 'B', '', 10)], places, new Map([[ab, leg(ab, 60)]]));
    expect(s.stops[2].start).toBe(12 * 60);
  });
  it('calcula el regreso al alojamiento', () => {
    const s = buildSchedule(day({ lodgingPlaceId: 'A' }), [stop('1', 'A', '09:00', 0), stop('2', 'B', '12:00', 60)], places, new Map());
    expect(s.closing?.need.id).toBe(legId('T', 'car', B, A));
  });
  it('respeta los nodos, suma las vistas y los ignora si cambia el origen', () => {
    const n = { id: 'n', lat: -24, lng: -65.4, type: 'view' as const, name: '', minutes: 15 };
    const route = { from: pointKey(A), nodes: [n], highlights: [{ id: 'h', name: '', a: A, b: B, view: true, minutes: 5 }, { id: 'i', name: '', a: A, b: B, view: false, minutes: 9 }] };
    const id = legId('T', 'car', A, B, [n]);
    const s = buildSchedule(day(), [stop('1', 'A', '09:00', 60), stop('2', 'B', '', 30, { route })], places, new Map([[id, leg(id, 90)]]));
    expect(s.stops[1]).toMatchObject({ pause: 20, start: 710, need: { id, via: [{ lat: -24, lng: -65.4 }] } });
    const other = buildSchedule(day(), [stop('1', 'A', '09:00', 60), stop('2', 'B', '', 30, { route: { ...route, from: 'otro' } })], places, new Map());
    expect(other.stops[1]).toMatchObject({ pause: 0, need: { id: ab, via: [] } });
  });
  it('avisa de cierres solo si entiende el horario', async () => {
    const check = await loadOpenCheck();
    const p = (openingHours: string) => place('A', -24.78, -65.41, { openingHours });
    expect(check(p('Tu-Su 09:00-18:00'), '2027-01-11', 600, 660)).toBe('closed'); // lunes
    expect(check(p('Tu-Su 09:00-18:00'), '2027-01-12', 600, 660)).toBe('open');
    expect(check(p('Tu-Su 09:00-18:00'), '2027-01-12', 1050, 1110)).toBe('partial');
    expect(check(p('de martes a domingo, preguntar'), '2027-01-11', 600, 660)).toBe('unknown');
    expect(check(p('Mo-Fr 09:00-18:00; PH off'), '2027-01-12', 600, 660)).toBe('open');
  });
});
describe('formato y geometría', () => {
  it('horas', () => {
    expect(parseTime('24:00')).toBeNull();
    expect(formatTime(1445)).toBe('00:05 (+1)');
    expect(ago(0, 3 * 3600e3)).toBe('hace 3 h');
  });
  it('lee y muestra 24 h y AM/PM', () => {
    expect([readTime('9'), readTime('930'), readTime('21:30'), readTime('9:30 pm'), readTime('12 am'), readTime('25:00'), readTime('hola')]).toEqual([540, 570, 1290, 1290, 0, null, null]);
    setHour12(true);
    expect([formatTime(0), formatTime(750), formatTime(1290)]).toEqual(['12:00 AM', '12:30 PM', '9:30 PM']);
    expect([readTime('2:30', true), readTime('2:30'), readTime('14:30')]).toEqual([870, 150, 870]);
    setHour12(false);
  });
  it('recorta un tramo aunque se marque al revés', () => {
    const line = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 0, lng: 2 }];
    expect(sliceLine(line, { lat: 0.01, lng: 1.5 }, { lat: 0, lng: 0.5 }).map((p) => p.lng)).toEqual([0.5, 1, 1.5]);
    expect(locate(line, { lat: 0, lng: 1.5 }).pos).toBeCloseTo(1.5);
  });
  it('enlaces seguros', () => {
    expect(safeUrl('javascript:alert(1)')).toBeNull();
    expect(safeUrl('museo.com.ar')).toBe('https://museo.com.ar/');
  });
  it('polilíneas de ida y vuelta', () => {
    const pts = [{ lat: -24.78901, lng: -65.41234 }, { lat: -24.7, lng: -65.4 }, { lat: -23.57765, lng: -65.39531 }];
    const back = decodePolyline(encodePolyline(pts));
    back.forEach((p, i) => { expect(p.lat).toBeCloseTo(pts[i].lat, 5); expect(p.lng).toBeCloseTo(pts[i].lng, 5); });
    expect(simplify([{ lat: 0, lng: 0 }, { lat: 0, lng: 0.5 }, { lat: 0, lng: 1 }])).toHaveLength(2);
  });
});
describe('estado de sincronización', () => {
  const ok: SyncState = { configured: true, account: 'x', online: true, running: false, hasToken: true, error: null, pending: 0, lastSync: 0 + 1 };
  const now = 180001;
  it.each([
    [{}, 'synced', 'Sincronizado hace 3 min'], [{ running: true }, 'running', 'Sincronizando…'],
    [{ pending: 4 }, 'pending', '4 cambios sin subir'], [{ online: false }, 'offline', 'Sin conexión'],
    [{ hasToken: false }, 'expired', 'Reconectar con Google'], [{ error: 'x' }, 'error', 'No se pudo sincronizar'],
    [{ account: null }, 'local', 'Solo en este dispositivo'], [{ lastSync: null }, 'pending', 'Sin sincronizar'],
  ])('%j', (x, kind, title) => expect(describeSync({ ...ok, ...x } as SyncState, now)).toMatchObject({ kind, title }));
});
