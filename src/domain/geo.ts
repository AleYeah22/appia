export interface Point { lat: number; lng: number }
const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function straightMeters(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export const samePoint = (a: Point, b: Point) => straightMeters(a, b) < 15;

export function decodePolyline(s: string, precision = 5): Point[] {
  const unit = 10 ** precision;
  const out: Point[] = [];
  let i = 0, lat = 0, lng = 0;
  const next = () => {
    let shift = 0, result = 0, byte: number;
    do { byte = s.charCodeAt(i++) - 63; result |= (byte & 31) << shift; shift += 5; } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) { lat += next(); lng += next(); out.push({ lat: lat / unit, lng: lng / unit }); }
  return out;
}
export function encodePolyline(points: Point[]): string {
  let out = '', pLat = 0, pLng = 0;
  const enc = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 32) { out += String.fromCharCode((32 | (n & 31)) + 63); n >>= 5; }
    out += String.fromCharCode(n + 63);
  };
  for (const p of points) {
    const lat = Math.round(p.lat * 1e5), lng = Math.round(p.lng * 1e5);
    enc(lat - pLat); enc(lng - pLng); pLat = lat; pLng = lng;
  }
  return out;
}
/** Posición más próxima a `p` sobre una línea: `pos` crece del origen al destino. */
export function locate(line: Point[], p: Point): { pos: number; point: Point; meters: number } {
  let best = { pos: 0, point: line[0] ?? p, meters: Infinity };
  const k = Math.cos(rad(p.lat));
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const dx = (b.lng - a.lng) * k, dy = b.lat - a.lat, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.lng - a.lng) * k * dx + (p.lat - a.lat) * dy) / len)) : 0;
    const point = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
    const meters = straightMeters(point, p);
    if (meters < best.meters) best = { pos: i - 1 + t, point, meters };
  }
  return best;
}
export function sliceLine(line: Point[], a: Point, b: Point): Point[] {
  if (line.length < 2) return [];
  const [from, to] = [locate(line, a), locate(line, b)].sort((x, y) => x.pos - y.pos);
  return [from.point, ...line.slice(Math.floor(from.pos) + 1, Math.ceil(to.pos)), to.point];
}

/** Douglas-Peucker iterativo; reduce el tamaño de las rutas guardadas. */
export function simplify(points: Point[], tolerance = 4): Point[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const k = Math.cos(rad(points[0].lat));
  const xy = points.map((p) => [rad(p.lng) * R * k, rad(p.lat) * R]);
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = xy[a], dx = xy[b][0] - ax, dy = xy[b][1] - ay, len2 = dx * dx + dy * dy;
    let max = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = xy[i];
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      if (d > max) { max = d; at = i; }
    }
    if (max > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
