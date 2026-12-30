import { beforeEach, describe, expect, it } from 'vitest';
import { AdIterDB, create, duplicateTrip, orderAt, patch, put, remove, removeCascade, restore, sorted } from '../../src/db/db';
import { syncOnce } from '../../src/sync/engine';
import type { RemoteItem, RemoteStore } from '../../src/sync/remoteStore';
import { dayLinks, exportJson, importJson, placesCsv } from '../../src/export/exports';
import { parseFile } from '../../src/export/file';
import type { Place, Trip } from '../../src/domain/types';
import { leg, place, stop } from './helpers';

class FakeDrive implements RemoteStore {
  files = new Map<string, RemoteItem & { body: Blob }>();
  n = 0;
  beforeUpdate?: () => Promise<void>;
  async list() { return [...this.files.values()]; }
  async md5(id: string) { const m = this.files.get(id)!.md5; const f = this.beforeUpdate; this.beforeUpdate = undefined; await f?.(); return f ? this.files.get(id)!.md5 : m; }
  async readText(id: string) { return this.files.get(id)!.body.text(); }
  async readBlob(id: string) { return this.files.get(id)!.body; }
  async create(_: string, tag: object, body: Blob) {
    const f = { id: `f${++this.n}`, md5: `m${this.n}`, createdTime: String(this.n).padStart(6, '0'), ...tag, body };
    this.files.set(f.id, f); return f;
  }
  async update(id: string, _: string, body: Blob) { const f = { ...this.files.get(id)!, md5: `m${++this.n}`, body }; this.files.set(id, f); return f; }
  async trash(id: string) { this.files.delete(id); }
}
let a: AdIterDB, b: AdIterDB, drive: FakeDrive, seq = 0;
const newDb = () => new AdIterDB(`t${++seq}`);
const trip = (d: AdIterDB, name = 'Norte') => create('trip', { name, description: '', startDate: '', endDate: '', folderId: null, archived: false, currency: 'ARS' }, d);
const name = async (d: AdIterDB, id: string) => ((await d.entities.get(id)) as Trip).name;
const wait = () => new Promise((r) => setTimeout(r, 3));

beforeEach(() => { a = newDb(); b = newDb(); drive = new FakeDrive(); });

describe('sincronización entre dos dispositivos', () => {
  it('lleva viajes y cambios en ambos sentidos', async () => {
    const t = await trip(a);
    await syncOnce(a, drive); await syncOnce(b, drive);
    expect(await name(b, t.id)).toBe('Norte');
    expect(await a.pending.count()).toBe(0);
    await patch('trip', t.id, { name: 'Salta' }, b);
    await syncOnce(b, drive); await syncOnce(a, drive);
    expect(await name(a, t.id)).toBe('Salta');
    expect(await a.conflicts.count()).toBe(0);
  });
  it('combina ediciones de distintas entidades y guarda la perdedora si es la misma', async () => {
    const t = await trip(a);
    const p = { ...place('P', 1, 1), tripId: t.id };
    await put([p], a);
    await syncOnce(a, drive); await syncOnce(b, drive);
    await patch('trip', t.id, { name: 'Desde A' }, a); await wait();
    await patch('trip', t.id, { name: 'Desde B' }, b);
    await patch('place', 'P', { notes: 'nota de A' }, a);
    await syncOnce(a, drive); await syncOnce(b, drive); await syncOnce(a, drive);
    for (const d of [a, b]) {
      expect(await name(d, t.id)).toBe('Desde B');
      expect(((await d.entities.get('P')) as Place).notes).toBe('nota de A');
    }
    const c = await b.conflicts.toArray();
    expect(c).toHaveLength(1);
    expect((c[0].lost as Trip).name).toBe('Desde A');
  });
  it('no resucita lo eliminado', async () => {
    const t = await trip(a);
    await put([{ ...place('P', 1, 1), tripId: t.id }], a);
    await syncOnce(a, drive); await syncOnce(b, drive);
    await remove(['P'], a);
    await syncOnce(a, drive); await syncOnce(b, drive); await syncOnce(b, drive); await syncOnce(a, drive);
    expect((await a.entities.get('P'))?.deletedAt).toBeTruthy();
    expect((await b.entities.get('P'))?.deletedAt).toBeTruthy();
    await restore(['P'], b); await syncOnce(b, drive); await syncOnce(a, drive);
    expect((await a.entities.get('P'))?.deletedAt).toBeUndefined();
  });
  it('repite si el archivo cambia justo antes de subir', async () => {
    const t = await trip(a);
    await put([{ ...place('P', 1, 1), tripId: t.id }], a);
    await syncOnce(a, drive); await syncOnce(b, drive);
    await patch('trip', t.id, { name: 'B' }, b);
    await patch('place', 'P', { notes: 'A' }, a);
    drive.beforeUpdate = () => syncOnce(b, drive);
    await syncOnce(a, drive); await syncOnce(b, drive);
    expect(await name(a, t.id)).toBe('B');
    expect(((await b.entities.get('P')) as Place).notes).toBe('A');
  });
  it('recupera cambios pisados por otra subida', async () => {
    const t = await trip(a);
    await syncOnce(a, drive); await syncOnce(b, drive);
    const file = [...drive.files.values()].find((f) => f.scope === t.id)!;
    const old = file.body;
    await patch('trip', t.id, { name: 'Nuevo' }, a); await syncOnce(a, drive);
    await drive.update(file.id, '', old);
    await syncOnce(a, drive); await syncOnce(b, drive);
    expect(await name(b, t.id)).toBe('Nuevo');
  });
  it('unifica archivos creados a la vez y no pierde nada', async () => {
    const t = await trip(a);
    await syncOnce(a, drive);
    const file = [...drive.files.values()].find((f) => f.scope === t.id)!;
    await drive.create('', { scope: t.id }, new Blob([JSON.stringify({ app: 'ad-iter', schemaVersion: 1, entities: [{ ...place('Q', 2, 2), tripId: t.id }] })]));
    await syncOnce(a, drive);
    expect(await a.entities.get('Q')).toBeTruthy();
    expect([...drive.files.values()].filter((f) => f.scope === t.id).map((f) => f.id)).toEqual([file.id]);
  });
  it('nunca sobrescribe un archivo remoto que no entiende', async () => {
    const t = await trip(a);
    await syncOnce(a, drive);
    const file = [...drive.files.values()].find((f) => f.scope === t.id)!;
    await drive.update(file.id, '', new Blob(['{"app":"ad-iter","schemaVersion":99,"entities":[]}']));
    await patch('trip', t.id, { name: 'x' }, a);
    await expect(syncOnce(a, drive)).rejects.toThrow(/más nueva/);
    expect(await drive.readText(file.id)).toContain('99');
    expect(await a.pending.count()).toBe(1);
  });
  it('sincroniza fotos', async () => {
    const t = await trip(a);
    const ph = await create('photo', { tripId: t.id, placeId: 'P', name: 'x', caption: '' }, a);
    await a.blobs.put({ id: ph.id, blob: new Blob(['img']) });
    await syncOnce(a, drive); await syncOnce(b, drive);
    expect(await b.blobs.get(ph.id)).toBeTruthy();
    await remove([ph.id], b); await syncOnce(b, drive);
    expect([...drive.files.values()].some((f) => f.photoId)).toBe(false);
  });
});

describe('datos', () => {
  it('ordena sin reescribir la lista, incluso con claves repetidas', () => {
    const l = [{ id: '1', order: 'a0' }, { id: '2', order: 'a0' }, { id: '3', order: 'a1' }];
    const k = orderAt(l, 2);
    expect(sorted([...l, { id: 'n', order: k }]).map((x) => x.id)).toEqual(['1', '2', 'n', '3']);
    expect(orderAt(l, 0) < 'a0').toBe(true);
  });
  it('borra en cascada y se puede deshacer', async () => {
    const t = await trip(a);
    await put([{ ...place('P', 1, 1), tripId: t.id }, { ...stop('S', 'P', '', 1), tripId: t.id }], a);
    const ids = await removeCascade(t.id, 'P', a);
    expect(ids.sort()).toEqual(['P', 'S']);
    await restore(ids, a);
    expect((await a.entities.get('S'))?.deletedAt).toBeUndefined();
  });
  it('duplica con referencias propias', async () => {
    const t = await trip(a);
    await put([{ ...place('P', 1, 1, { visitedAt: 5 }), tripId: t.id }, { ...stop('S', 'P', '', 1), tripId: t.id },
      { ...leg(`leg|${t.id}|car|1.00000,1.00000|2.00000,2.00000`, 5), tripId: t.id }], a);
    const id = await duplicateTrip(t.id, a);
    const copy = await a.entities.where('tripId').equals(id).toArray();
    const p = copy.find((e) => e.kind === 'place')!, s = copy.find((e) => e.kind === 'stop')!;
    expect(p.id).not.toBe('P');
    expect(s).toMatchObject({ placeId: p.id });
    expect((p as Place).visitedAt).toBeUndefined();
    expect(copy.find((e) => e.kind === 'leg')!.id).toBe(`leg|${id}|car|1.00000,1.00000|2.00000,2.00000`);
  });
  it('exporta e importa sin pérdidas; repetir crea una copia', async () => {
    const t = await trip(a, 'Norte ñandú');
    await put([{ ...place('P', 1, 1, { notes: 'áé"' }), tripId: t.id }], a);
    const json = await exportJson([t.id], a);
    await importJson(json, b);
    expect(((await b.entities.get('P')) as Place).notes).toBe('áé"');
    await importJson(json, b);
    const trips = (await b.entities.where('kind').equals('trip').toArray()) as Trip[];
    expect(trips.map((x) => x.name).sort()).toEqual(['Norte ñandú', 'Norte ñandú (importado)']);
    expect(await b.entities.where('kind').equals('place').count()).toBe(2);
  });
  it('une la historia antigua con la descripción', () => {
    const old = { ...place('P', 1, 1), description: 'Uno', history: 'Dos', sources: { history: { trust: 'personal' } } };
    const [p] = parseFile(JSON.stringify({ app: 'ad-iter', schemaVersion: 1, entities: [old] })).entities as Place[];
    expect(p).toMatchObject({ description: 'Uno\n\nDos', sources: { description: { trust: 'personal' } } });
    expect(p).not.toHaveProperty('history');
  });
  it('rechaza rutas dañadas', () => {
    const f = (route: unknown) => JSON.stringify({ app: 'appia', schemaVersion: 1, entities: [{ ...stop('S', null, '', 1), route }] });
    expect(() => parseFile(f({ from: 'x', nodes: [{}], highlights: [] }))).toThrow(/1 registros/);
    expect(parseFile(f({ from: 'x', nodes: [], highlights: [] })).entities).toHaveLength(1);
  });
  it('rechaza archivos dañados', () => {
    expect(() => parseFile('{')).toThrow(/dañado/);
    expect(() => parseFile('{"app":"ad-iter","schemaVersion":1,"entities":[{"id":"x","kind":"place"}]}')).toThrow(/1 registros/);
  });
  it('CSV con acentos, comillas y sin fórmulas', () => {
    const csv = placesCsv([place('Pucará, "alto"', -23.5, -65.4, { notes: '=HYPERLINK("x")' })], new Map());
    expect(csv.startsWith('\uFEFFNombre')).toBe(true);
    expect(csv).toContain('"Pucará, ""alto"""');
    expect(csv).toContain(',-23.5,-65.4,');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
  it('divide los días largos en varios enlaces encadenados', () => {
    const pts = Array.from({ length: 14 }, (_, i) => ({ lat: i, lng: i }));
    const l = dayLinks(pts, 'car').map((u) => new URL(u).searchParams);
    expect(l).toHaveLength(2);
    expect(l[0].get('destination')).toBe(l[1].get('origin'));
    expect(l[1].get('destination')).toBe('13,13');
  });
});
