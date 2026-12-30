import type { Place, TravelMode } from '../domain/types';
import { decodePolyline, encodePolyline, simplify, straightMeters, type Point } from '../domain/geo';

export class ServiceError extends Error { constructor(text: string, readonly status?: number) { super(text); } }
export async function getJson(url: string, service: string, init?: RequestInit) {
  let r: Response;
  try { r = await fetch(url, init); } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ServiceError(navigator.onLine ? `${service} no responde.` : 'Esta función necesita internet.');
  }
  if (r.status === 429) throw new ServiceError(`${service} está saturado. Prueba en un minuto.`);
  if (!r.ok) throw new ServiceError(`${service} no está disponible (error ${r.status}).`, r.status);
  return r.json();
}

/* ---------- Búsqueda: Photon ---------- */
export interface Found {
  name: string; lat: number; lng: number; osmId: string; key: string; value: string;
  address: string; city: string; state: string; country: string; countryCode: string; label: string;
}
interface PhotonFeature { properties: Record<string, string>; geometry: { coordinates: [number, number] } }
function toFound(f: PhotonFeature): Found {
  const p = f.properties;
  const type = { N: 'node', W: 'way', R: 'relation' }[p.osm_type] ?? 'node';
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const city = p.city ?? (p.osm_key === 'place' ? p.name : p.county) ?? '';
  const name = p.name ?? (street || 'Lugar sin nombre');
  return {
    name, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], osmId: `${type}/${p.osm_id}`, key: p.osm_key, value: p.osm_value,
    address: street, city, state: p.state ?? '', country: p.country ?? '', countryCode: (p.countrycode ?? '').toLowerCase(),
    label: [...new Set([street, city, p.state, p.country])].filter((x) => x && x !== name).join(', '),
  };
}
export async function searchPlaces(q: string, near: Point | null, signal?: AbortSignal): Promise<Found[]> {
  const p = new URLSearchParams({ q, limit: '8', ...(near && { lat: near.lat.toFixed(3), lon: near.lng.toFixed(3) }) });
  return (await getJson(`https://photon.komoot.io/api/?${p}`, 'El buscador', { signal })).features.map(toFound);
}
export async function reverse(pt: Point): Promise<Found | null> {
  const p = new URLSearchParams({ lat: String(pt.lat), lon: String(pt.lng), limit: '1' });
  const f = (await getJson(`https://photon.komoot.io/reverse?${p}`, 'El buscador')).features[0];
  return f ? toFound(f) : null;
}

/* ---------- Rutas: OSRM de FOSSGIS, máximo una consulta por segundo ---------- */
/** Cola que hace las consultas de a una, con una pausa entre ellas. */
export function spacer(ms: number) {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job);
    queue = run.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, ms)));
    return run;
  };
}
const spaced = spacer(1100);
export type RoadMode = Exclude<TravelMode, 'transit'>;
const PROFILE: Record<RoadMode, string> = { car: 'routed-car', foot: 'routed-foot', bike: 'routed-bike' };
export interface Route { meters: number; seconds: number; polyline: string }
export function route(from: Point, to: Point, mode: RoadMode, via: Point[] = []): Promise<Route> {
  return spaced(async () => {
    const url = `https://routing.openstreetmap.de/${PROFILE[mode]}/route/v1/driving/${[from, ...via, to].map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';')}?overview=full&geometries=polyline`;
    const j = await getJson(url, 'El servicio de rutas');
    const r = j.routes?.[0];
    if (j.code !== 'Ok' || !r) throw new ServiceError('No se encontró una ruta entre estos lugares.');
    // OSRM ajusta cada punto a la vía más próxima. Si queda lejísimos, la ruta no lleva al lugar.
    if (j.waypoints?.some((w: { distance: number }) => w.distance > 5000)) throw new ServiceError('No hay caminos registrados cerca de uno de los puntos.');
    return { meters: r.distance, seconds: r.duration, polyline: encodePolyline(simplify(decodePolyline(r.geometry))) };
  });
}

/* ---------- Datos de OpenStreetMap: Overpass ---------- */
type Tags = Record<string, string>;
interface OsmElement { type: string; id: number; lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Tags }
const overpass = async (query: string): Promise<OsmElement[]> => {
  const j = await getJson('https://overpass-api.de/api/interpreter', 'OpenStreetMap', { method: 'POST', body: new URLSearchParams({ data: query }) });
  if (/timed out|out of memory/i.test(j.remark ?? '')) throw new ServiceError('La búsqueda es demasiado amplia. Prueba con un radio menor.');
  return j.elements;
};
export type NearbyKind = 'food' | 'lodging' | 'attraction';
const NEARBY: Record<NearbyKind, string[]> = {
  food: ['[amenity~"^(restaurant|cafe|fast_food)$"]'],
  lodging: ['[tourism~"^(hotel|hostel|guest_house|apartment|motel|camp_site)$"]'],
  attraction: ['[tourism~"^(attraction|museum|gallery|viewpoint)$"]', '[historic~"^(monument|archaeological_site|ruins|castle|church|memorial|fort)$"]'],
};
export interface Nearby extends Found { meters: number; tags: Tags }
export async function nearby(pt: Point, kind: NearbyKind, radius: number): Promise<Nearby[]> {
  const parts = NEARBY[kind].map((f) => `nwr(around:${radius},${pt.lat},${pt.lng})${f}[name];`).join('');
  const seen = new Set<string>();
  return (await overpass(`[out:json][timeout:25];(${parts});out center 150;`)).flatMap((e) => {
    const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon, t = e.tags ?? {};
    const osmId = `${e.type}/${e.id}`;
    if (lat === undefined || lng === undefined || seen.has(osmId)) return [];
    seen.add(osmId);
    const key = ['historic', 'tourism', 'amenity'].find((k) => t[k]) ?? '';
    return [{
      name: t.name, lat, lng, osmId, key, value: t[key] ?? '', address: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' '),
      city: t['addr:city'] ?? '', state: '', country: '', countryCode: '', label: '', meters: straightMeters(pt, { lat, lng }), tags: t,
    }];
  }).sort((a, b) => a.meters - b.meters).slice(0, 60);
}

/** Propuesta de datos con su fuente. No incluye campos que la fuente no tenga. */
export interface Suggestion { field: 'openingHours' | 'price' | 'website' | 'address' | 'description'; value: string; source: string }
export async function osmDetails(place: Pick<Place, 'osmId'>): Promise<Suggestion[]> {
  const m = /^(node|way|relation)\/(\d+)$/.exec(place.osmId ?? '');
  if (!m) throw new ServiceError('Este lugar no está vinculado a OpenStreetMap.');
  const t = (await overpass(`[out:json][timeout:20];${m[1]}(${m[2]});out tags;`))[0]?.tags;
  if (!t) throw new ServiceError('OpenStreetMap ya no tiene este lugar.');
  const osm = `https://www.openstreetmap.org/${place.osmId}`;
  const out: Suggestion[] = [];
  const add = (field: Suggestion['field'], value: string | undefined, source = osm) => { if (value) out.push({ field, value, source }); };
  add('openingHours', t.opening_hours);
  add('price', t.charge ?? (t.fee === 'no' ? 'Gratis' : t.fee === 'yes' ? 'Entrada de pago (importe sin datos)' : undefined));
  add('website', t.website ?? t['contact:website']);
  add('address', [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' '));
  const wiki = await summary(t).catch(() => null);
  if (wiki) add('description', wiki.text, wiki.url);
  return out;
}
async function summary(t: Tags): Promise<{ text: string; url: string } | null> {
  let title = /^es:(.+)/.exec(t.wikipedia ?? '')?.[1];
  if (!title && /^Q\d+$/.test(t.wikidata ?? '')) {
    const p = new URLSearchParams({ action: 'wbgetentities', ids: t.wikidata, props: 'sitelinks', sitefilter: 'eswiki', format: 'json', origin: '*' });
    title = (await getJson(`https://www.wikidata.org/w/api.php?${p}`, 'Wikidata')).entities?.[t.wikidata]?.sitelinks?.eswiki?.title;
  }
  if (!title) return null;
  const j = await getJson(`https://es.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, 'Wikipedia');
  return j.type === 'standard' && j.extract ? { text: j.extract, url: j.content_urls.desktop.page } : null;
}

/* ---------- Fotos con licencia para reutilizar: Wikimedia ---------- */
export interface PhotoIdea { title: string; thumb: string; full: string; credit: string; page: string }
interface WikiFile { title: string; imageinfo?: { mime: string; width: number; thumburl: string; descriptionurl: string; extmetadata?: Record<string, { value: string }> }[] }
const plainText = (html: string) => (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '').replace(/\s+/g, ' ').trim();
async function wikiFiles(host: string, params: Record<string, string>): Promise<PhotoIdea[]> {
  const p = new URLSearchParams({
    action: 'query', format: 'json', origin: '*', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName', iiurlwidth: '1280', ...params,
  });
  const j = await getJson(`https://${host}/w/api.php?${p}`, 'Wikimedia');
  if (j.error) throw new ServiceError('Wikimedia está saturado. Prueba en un minuto.');
  return (Object.values(j.query?.pages ?? {}) as WikiFile[]).flatMap((f) => {
    const i = f.imageinfo?.[0];
    if (!i || i.mime !== 'image/jpeg' || i.width < 500) return [];
    const license = i.extmetadata?.LicenseShortName?.value;
    // Sin licencia conocida no se propone guardarla.
    if (!license) return [];
    return [{
      title: f.title.replace(/^[^:]+:/, '').replace(/\.\w+$/, ''), full: i.thumburl, thumb: i.thumburl.replace('/1280px-', '/330px-'),
      credit: `${plainText(i.extmetadata?.Artist?.value ?? '').slice(0, 80) || 'Autor sin datos'}, ${license}`, page: i.descriptionurl,
    }];
  });
}
/** Combina tres vías independientes; basta con que una responda. */
export async function photoIdeas(p: Pick<Place, 'name' | 'city' | 'lat' | 'lng'>): Promise<PhotoIdea[]> {
  const all = await Promise.allSettled([
    wikiFiles('es.wikipedia.org', { generator: 'images', gimlimit: '20', titles: p.name, redirects: '1' }),
    wikiFiles('commons.wikimedia.org', { generator: 'search', gsrnamespace: '6', gsrlimit: '10', gsrsearch: `${p.name} ${p.city}`.trim() }),
    wikiFiles('commons.wikimedia.org', { generator: 'geosearch', ggsnamespace: '6', ggslimit: '10', ggsradius: '250', ggscoord: `${p.lat}|${p.lng}` }),
  ]);
  const ok = all.filter((r) => r.status === 'fulfilled');
  if (!ok.length) throw (all[0] as PromiseRejectedResult).reason;
  return [...new Map(ok.flatMap((r) => r.value).map((x) => [x.title, x])).values()].slice(0, 9);
}
