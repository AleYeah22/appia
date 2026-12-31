import { expect, type BrowserContext, type Page } from '@playwright/test';
import { encodePolyline } from '../../src/domain/geo';

const feature = (name: string, id: number, lng: number, lat: number, key: string, value: string) => ({
  properties: { name, osm_type: 'N', osm_id: id, osm_key: key, osm_value: value, city: 'Tilcara', state: 'Jujuy', country: 'Argentina', countrycode: 'AR' }, geometry: { coordinates: [lng, lat] },
});
const PLACES = [
  feature('Pucará de Tilcara', 1, -65.4024, -23.5863, 'historic', 'archaeological_site'),
  feature('Museo Terry', 2, -65.3953, -23.5776, 'tourism', 'museum'),
  feature('Salta', 3, -65.4117, -24.7892, 'place', 'city'),
];
export const net = { routes: 0, transit: [] as URL[], noTransit: false };
export async function mockServices(ctx: BrowserContext) {
  const json = (body: unknown) => ({ json: body, headers: { 'access-control-allow-origin': '*' } });
  await ctx.route(/^https:\/\//, (r) => r.abort());
  await ctx.route(/tiles\.openfreemap\.org\/styles/, (r) => r.fulfill(json({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#dfe8e6' } }] })));
  await ctx.route(/photon\.komoot\.io\/api/, (r) => {
    const q = new URL(r.request().url()).searchParams.get('q')!.toLowerCase();
    return r.fulfill(json({ features: PLACES.filter((p) => p.properties.name.toLowerCase().includes(q)) }));
  });
  await ctx.route(/photon\.komoot\.io\/reverse/, (r) => r.fulfill(json({ features: [PLACES[1]] })));
  await ctx.route(/routing\.openstreetmap\.de/, (r) => { net.routes++;
    const pts = /driving\/([^?]+)/.exec(r.request().url())![1].split(';').map((x) => { const [lng, lat] = x.split(',').map(Number); return { lat, lng }; });
    return r.fulfill(json({ code: 'Ok', waypoints: [{ distance: 3 }, { distance: 3 }], routes: [{ distance: 12000, duration: 1800 + (pts.length - 2) * 600, geometry: encodePolyline(pts) }] })); });
  net.transit = []; net.noTransit = false;
  await ctx.route(/api\.transitous\.org/, (r) => {
    const u = new URL(r.request().url()), q = u.searchParams, t = Date.parse(q.get('time')!), end = (k: string) => { const [lat, lng] = q.get(k)!.split(',').map(Number); return { lat, lng }; };
    net.transit.push(u);
    if (net.noTransit) return r.fulfill(json({ itineraries: [], direct: [] }));
    const a = end('fromPlace'), b = end('toPlace'), iso = (min: number) => new Date(t + min * 60000).toISOString();
    const leg = (mode: string, s: number, e: number, x = {}) => ({ mode, startTime: iso(s), endTime: iso(e), from: { name: 'Terminal', lat: a.lat, lon: a.lng }, to: { name: 'Plaza', lat: b.lat, lon: b.lng }, ...x });
    return r.fulfill(json({ direct: [], itineraries: [{ startTime: iso(5), endTime: iso(40), duration: 2100, legs: [leg('WALK', 5, 10), leg('BUS', 10, 38, { routeShortName: '7', headsign: 'Centro' }), leg('WALK', 38, 40)] }] }));
  });
  await ctx.route(/es\.wikipedia\.org\/w\/api/, (r) => r.fulfill(json({ query: { pages: { 1: { title: 'Archivo:Pucara.jpg', imageinfo: [{ mime: 'image/jpeg', width: 2000, thumburl: 'https://upload.wikimedia.org/x/1280px-Pucara.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Pucara.jpg', extmetadata: { Artist: { value: '<b>Ana</b>' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] } } } })));
  await ctx.route(/upload\.wikimedia\.org/, (r) => r.fulfill({ path: 'public/icon-192.png', headers: { 'access-control-allow-origin': '*' } }));
}
export async function newTrip(page: Page, name = 'Norte', from = '2027-01-11', to = '2027-01-13') {
  await page.goto('/');
  await page.getByRole('button', { name: 'Nuevo viaje' }).first().click();
  await page.getByLabel('Nombre', { exact: true }).fill(name);
  await page.getByLabel('Desde').fill(from);
  await page.getByLabel('Hasta').fill(to);
  await page.getByRole('button', { name: 'Crear viaje' }).click();
  await expect(page.locator('.day').first()).toBeAttached();
}
export async function addPlace(page: Page, query: string, day: string) {
  await page.getByLabel('Buscar un lugar').fill(query);
  await page.locator('.results button').first().click();
  await page.locator('#d-day').selectOption({ label: day });
  await page.getByRole('button', { name: 'Agregar al viaje' }).click();
  await expect(page.locator('.draft')).toHaveCount(0);
}

/** Google Drive en memoria. Se puede compartir entre contextos para simular dos dispositivos. */
export class FakeDrive {
  files = new Map<string, { id: string; name: string; md5Checksum: string; createdTime: string; mimeType?: string; appProperties: Record<string, string>; body: string; owner: string }>();
  /** Personas invitadas a cada archivo, y archivos que cada una autorizó en la ventana de Google. */
  shared = new Map<string, Set<string>>(); picked = new Set<string>(); mails: string[] = [];
  n = 0; user = 'u1'; expired = false; down = false; delay = 0;
  async attach(ctx: BrowserContext, who?: string) {
    const me = () => who ?? this.user;
    const can = (id: string) => this.files.get(id)?.owner === me() || (!!this.shared.get(id)?.has(me()) && this.picked.has(`${me()}|${id}`));
    await ctx.route(/apis\.google\.com\/js\/api\.js/, (r) => r.fulfill({ contentType: 'text/javascript', body: `window.gapi = { load: (_, o) => o.callback() }; google.picker = (() => { let ids, cb; const b = new Proxy({}, { get: (_, k) => (x) => { if (k === 'setCallback') cb = x; if (k === 'build') return { setVisible: () => fetch('https://www.googleapis.com/elegir?ids=' + ids).then(() => cb({ action: 'picked' })) }; return b; } }); return { ViewId: {}, Feature: {}, DocsView: function () { return { setFileIds(x) { ids = x; return this; } }; }, PickerBuilder: function () { return b; } }; })();` }));
    await ctx.addInitScript(() => {
      (window as any).google = { accounts: { oauth2: { revoke() {}, initTokenClient: (o: any) => ({ requestAccessToken: () => setTimeout(() => o.callback({ access_token: 'tok', expires_in: 3600, scope: o.scope }), 5) }) } } };
    });
    await ctx.route(/www\.googleapis\.com/, async (r) => {
      const req = r.request(), url = new URL(req.url()), method = req.method();
      if (this.delay) await new Promise((ok) => setTimeout(ok, this.delay));
      if (this.expired) return r.fulfill({ status: 401, json: {} });
      if (this.down) return r.fulfill({ status: 403, json: { error: { errors: [{ reason: 'storageQuotaExceeded' }] } } });
      if (url.pathname === '/elegir') { for (const x of url.searchParams.get('ids')!.split(',')) if (this.shared.get(x)?.has(me())) this.picked.add(`${me()}|${x}`); return r.fulfill({ json: {} }); }
      if (url.pathname.endsWith('/about')) return r.fulfill({ json: { user: { permissionId: me(), emailAddress: `${me()}@prueba.test` } } });
      const id = /files\/([^/?]+)/.exec(url.pathname)?.[1];
      if (method === 'GET' && !id) {
        const q = url.searchParams.get('q')!;
        const pairs = [...q.matchAll(/key='(\w+)' and value='([\w-]+)'/g)];
        return r.fulfill({ json: { files: [...this.files.values()].filter((f) => f.owner === me() && pairs.every(([, k, v]) => f.appProperties[k] === v)).map(({ body: _, ...f }) => f) } });
      }
      if (id && !can(id)) return r.fulfill({ status: 404, json: { error: { errors: [{ reason: 'notFound' }] } } });
      if (url.pathname.includes('/permissions')) {
        const set = this.shared.get(id!) ?? new Set<string>(); this.shared.set(id!, set);
        if (method === 'POST') { const m = JSON.parse(req.postData()!).emailAddress; set.add(m.split('@')[0]); if (url.searchParams.get('emailMessage')) this.mails.push(url.searchParams.get('emailMessage')!); return r.fulfill({ json: { id: m } }); }
        if (method === 'DELETE') { set.delete(url.pathname.split('/').pop()!); return r.fulfill({ status: 204 }); }
        return r.fulfill({ json: { permissions: [{ id: this.files.get(id!)!.owner, type: 'user', role: 'owner' }, ...[...set].map((u) => ({ id: u, type: 'user', role: 'writer', emailAddress: `${u}@prueba.test`, displayName: u }))] } });
      }
      if (method === 'GET') { const f = this.files.get(id!)!; return url.searchParams.get('alt') ? r.fulfill({ body: f.body }) : r.fulfill({ json: { id: f.id, md5Checksum: f.md5Checksum, createdTime: f.createdTime, appProperties: f.appProperties, trashed: false, ownedByMe: f.owner === me(), owners: [{ displayName: 'Ana' }] } }); }
      const raw = (await req.postDataBuffer())!.toString('utf8');
      let meta: any, body = '';
      if (url.pathname.startsWith('/upload')) {
        const b = /boundary=(.+)$/.exec((await req.allHeaders())['content-type'])![1];
        const parts = raw.split(`--${b}`).slice(1, 3).map((p) => p.slice(p.indexOf('\r\n\r\n') + 4, -2));
        meta = JSON.parse(parts[0]); body = parts[1];
      } else meta = JSON.parse(raw);
      if (meta.trashed) { this.files.delete(id!); return r.fulfill({ json: {} }); }
      const k = ++this.n, old = id ? this.files.get(id) : undefined;
      const f = { appProperties: {}, ...old, ...meta, id: id ?? `f${k}`, md5Checksum: `m${k}`, createdTime: old?.createdTime ?? String(k).padStart(5, '0'), body: body || (old?.body ?? ''), owner: old?.owner ?? me() };
      this.files.set(f.id, f);
      const { body: _, ...out } = f;
      return r.fulfill({ json: out });
    });
  }
}
