import { beforeEach, describe, expect, it } from 'vitest';
import { AdIterDB, create, duplicateTrip, linkId, orderAt, patch, put, remove, removeCascade, restore, sorted } from '../../src/db/db';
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
  async info(id: string) { const f = this.files.get(id); return f ? { ...f, owned: true, ownerName: 'Ana' } : null; }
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

/** Vista del mismo Drive para otra persona: solo ve lo suyo y lo que le compartieron. */
class Guest implements RemoteStore {
  own = new FakeDrive(); access = true;
  constructor(private shared: FakeDrive, private ids: string[]) { this.own.n = 1000; }
  private at(id: string) { if (this.ids.includes(id)) { if (!this.access) throw new Error('404'); return this.shared; } return this.own; }
  list() { return this.own.list(); }
  async info(id: string) { return this.ids.includes(id) && !this.access ? null : { ...(await this.at(id).info(id))!, owned: false }; }
  async md5(id: string) { return this.at(id).md5(id); }
  async readText(id: string) { return this.at(id).readText(id); }
  async readBlob(id: string) { return this.at(id).readBlob(id); }
  create(n: string, t: object, b: Blob) { return this.own.create(n, t, b); }
  async update(id: string, n: string, b: Blob) { return this.at(id).update(id, n, b); }
  async trash(id: string) { return this.at(id).trash(id); }
}
describe('viajes compartidos entre personas', () => {
  const share = async () => {
    const t = await trip(a);
    await syncOnce(a, drive);
    const fileId = [...drive.files.values()].find((f) => f.scope === t.id)!.id;
    const photosId = (await drive.create('', { bundle: t.id }, new Blob(['{"photos":{}}']))).id;
    const base = { id: linkId(t.id), sharedId: t.id, fileId, photosId, ownerName: 'Ana' };
    await create('link', { ...base, owner: true }, a);
    await patch('trip', t.id, {}, a);
    const guest = new Guest(drive, [fileId, photosId]);
    await create('link', { ...base, owner: false }, b);
    return { t, guest, fileId };
  };
  const both = async (guest: Guest) => { for (let i = 0; i < 2; i++) { await syncOnce(a, drive); await syncOnce(b, guest); } await syncOnce(a, drive); };

  it('los dos editan, y ven las categorías y fotos del otro', async () => {
    const { t, guest } = await share();
    const cat = await create('category', { name: 'Miradores', color: '#112233', icon: 'view', hidden: false, order: 'z', group: 'attraction' }, a);
    await put([{ ...place('P', 1, 1, { categoryIds: [cat.id] }), tripId: t.id }], a);
    const pa = await create('photo', { tripId: t.id, placeId: 'P', name: 'de A', caption: '' }, a);
    await a.blobs.put({ id: pa.id, blob: new Blob(['A']) });
    await both(guest);
    expect(await b.entities.get(cat.id)).toMatchObject({ name: 'Miradores' });
    expect(await b.blobs.get(pa.id)).toBeTruthy();
    const pb = await create('photo', { tripId: t.id, placeId: 'P', name: 'de B', caption: '' }, b);
    await b.blobs.put({ id: pb.id, blob: new Blob(['B']) });
    await patch('trip', t.id, { name: 'De A' }, a); await patch('place', 'P', { notes: 'de B' }, b);
    await both(guest);
    for (const d of [a, b]) { expect(await name(d, t.id)).toBe('De A'); expect(await d.entities.get('P')).toMatchObject({ notes: 'de B' }); expect(await d.blobs.count()).toBe(2); expect(await d.pending.count()).toBe(0); }
    // Nada del viaje ajeno termina en el Drive del invitado.
    expect([...guest.own.files.values()].map((f) => f.scope)).toEqual(['library']);
    await remove([pa.id], b); await both(guest);
    expect(JSON.parse(await drive.readText([...drive.files.values()].find((f) => 'bundle' in f)!.id)).photos).not.toHaveProperty(pa.id);
  });
  it('salir no borra el viaje a los demás, y se aplica en los otros dispositivos', async () => {
    const { t, guest } = await share(); await both(guest);
    const c = newDb(); await syncOnce(c, guest);
    expect(await name(c, t.id)).toBe('Norte');
    await patch('link', linkId(t.id), { deletedAt: Date.now() }, b);
    await syncOnce(b, guest); await syncOnce(c, guest); await syncOnce(a, drive);
    expect([await b.entities.get(t.id), await c.entities.get(t.id)]).toEqual([undefined, undefined]);
    expect((await a.entities.get(t.id))?.deletedAt).toBeUndefined();
  });
  it('si se quita el acceso, se conserva lo guardado y se recupera al volver', async () => {
    const { t, guest } = await share(); await both(guest);
    guest.access = false; await patch('trip', t.id, { name: 'Sin acceso' }, b); await syncOnce(b, guest);
    expect(await name(b, t.id)).toBe('Sin acceso');
    expect((await b.remote.get(t.id))?.lost).toBe(true);
    expect(await guest.own.list()).toHaveLength(1);
    guest.access = true; await both(guest);
    expect((await b.remote.get(t.id))?.lost).toBeUndefined();
    expect(await name(a, t.id)).toBe('Sin acceso');
  });
  it('si el dueño borra el archivo en Drive, el viaje se vuelve a guardar sin compartir', async () => {
    const { t, fileId } = await share(); await syncOnce(a, drive);
    await drive.trash(fileId); await syncOnce(a, drive);
    expect((await a.entities.get(linkId(t.id)))?.deletedAt).toBeTruthy();
    expect([...drive.files.values()].some((f) => f.scope === t.id)).toBe(true);
  });
  it('las copias exportadas no incluyen enlaces de otras cuentas', async () => {
    await share();
    expect(await exportJson(undefined, a)).not.toContain('"kind":"link"');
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
