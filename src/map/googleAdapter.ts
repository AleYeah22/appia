import type { Point } from '../domain/geo';
import { markerElement, markerKey, userElement, type MapAdapter, type MapEvents, type MarkerSpec } from './types';

let loading: Promise<void> | null = null;
let failed: string | null = null;
const failListeners = new Set<(m: string) => void>();
/** Google notifica las claves inválidas mediante una función global, no como error de carga. */
export function onGoogleFailure(f: (m: string) => void) { if (failed) f(failed); failListeners.add(f); return () => { failListeners.delete(f); }; }

export function loadGoogle(key: string): Promise<void> {
  return (loading ??= new Promise<void>((ok, fail) => {
    const w = window as unknown as Record<string, unknown>;
    w.gm_authFailure = () => {
      failed = 'Google rechazó la clave. Revisa que sea correcta, que la facturación esté activa y que este sitio esté autorizado.';
      failListeners.forEach((f) => f(failed!));
    };
    w.__adIterMaps = () => ok();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?${new URLSearchParams({ key, v: 'weekly', loading: 'async', language: 'es', callback: '__adIterMaps' })}`;
    s.onerror = () => { loading = null; s.remove(); fail(new Error('No se pudo cargar Google Maps.')); };
    document.head.append(s);
  }));
}

export async function createGoogleMap(key: string, el: HTMLElement, center: Point, zoom: number, ev: MapEvents): Promise<MapAdapter> {
  await loadGoogle(key);
  const { Map: GMap, OverlayView, Polyline } = (await google.maps.importLibrary('maps')) as google.maps.MapsLibrary;
  const map = new GMap(el, { center, zoom, streetViewControl: false, mapTypeControl: false, fullscreenControl: false, clickableIcons: false, gestureHandling: 'greedy', scaleControl: true });
  map.addListener('click', (e: google.maps.MapMouseEvent) => { if (e.latLng) ev.onClick({ lat: e.latLng.lat(), lng: e.latLng.lng() }); });

  class Html extends OverlayView {
    constructor(private node: HTMLElement, private at: Point) {
      super();
      node.style.position = 'absolute';
      OverlayView.preventMapHitsFrom(node);
      this.setMap(map);
    }
    move(p: Point) { this.at = p; this.draw(); }
    drag(done: (p: Point) => void) {
      this.node.style.touchAction = 'none';
      this.node.addEventListener('pointerdown', (down) => {
        down.stopPropagation();
        const start = this.getProjection().fromLatLngToDivPixel(new google.maps.LatLng(this.at.lat, this.at.lng))!;
        let moved = false;
        const move = (e: PointerEvent) => {
          moved ||= Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 4;
          const ll = moved && this.getProjection().fromDivPixelToLatLng(new google.maps.Point(start.x + e.clientX - down.clientX, start.y + e.clientY - down.clientY));
          if (ll) this.move({ lat: ll.lat(), lng: ll.lng() });
        };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointercancel', up); if (moved) done(this.at); };
        addEventListener('pointermove', move);
        addEventListener('pointerup', up, { once: true });
        addEventListener('pointercancel', up, { once: true });
      });
    }
    onAdd() { this.getPanes()!.overlayMouseTarget.append(this.node); }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(new google.maps.LatLng(this.at.lat, this.at.lng));
      if (p) { this.node.style.left = `${p.x}px`; this.node.style.top = `${p.y}px`; }
    }
    onRemove() { this.node.remove(); }
  }
  const markers = new Map<string, { key: string; o: Html }>();
  let lines: google.maps.Polyline[] = [], user: Html | undefined;
  return {
    setMarkers(list: MarkerSpec[]) {
      const keep = new Set(list.map((m) => m.id));
      for (const [id, x] of markers) if (!keep.has(id)) { x.o.setMap(null); markers.delete(id); }
      for (const s of list) {
        const k = markerKey(s), old = markers.get(s.id);
        if (old?.key === k) continue;
        old?.o.setMap(null);
        const node = markerElement(s, () => ev.onMarker(s.id));
        node.style.transform = s.small ? 'translate(-50%, -50%)' : 'translate(-50%, -100%)';
        const o = new Html(node, s);
        if (s.draggable) o.drag((p) => ev.onDrag(s.id, p));
        markers.set(s.id, { key: k, o });
      }
    },
    setLines(list) {
      lines.forEach((l) => l.setMap(null));
      lines = list.map((l) => {
        const g = new Polyline({ map, path: l.points, strokeColor: l.highlight ? '#f4b41a' : l.color, strokeWeight: l.highlight ? 15 : 5, strokeOpacity: l.dashed ? 0.55 : 0.9, zIndex: l.highlight ? 1 : 2 });
        g.addListener('click', (e: google.maps.PolyMouseEvent) => { if (e.latLng) ev.onLine(l.id, { lat: e.latLng.lat(), lng: e.latLng.lng() }); });
        return g;
      });
    },
    setUser(p) {
      if (!p) { user?.setMap(null); user = undefined; return; }
      if (user) return user.move(p);
      const node = userElement();
      node.style.transform = 'translate(-50%, -50%)';
      user = new Html(node, p);
    },
    setBase(b) { map.setMapTypeId(b === 'satellite' ? 'hybrid' : 'roadmap'); },
    fit(points) {
      if (!points.length) return;
      const b = new google.maps.LatLngBounds();
      points.forEach((p) => b.extend(p));
      map.fitBounds(b, { top: 105, bottom: 50, left: 50, right: 50 });
      google.maps.event.addListenerOnce(map, 'idle', () => { if ((map.getZoom() ?? 0) > 15) map.setZoom(15); });
    },
    flyTo(p, z) { map.panTo(p); map.setZoom(z ?? Math.max(map.getZoom() ?? 0, 13)); },
    center() { const c = map.getCenter(); return c ? { lat: c.lat(), lng: c.lng() } : center; },
    destroy() { markers.forEach((m) => m.o.setMap(null)); google.maps.event.clearInstanceListeners(map); el.replaceChildren(); },
  };
}

/* ---------- Datos en vivo: se muestran, no se guardan ---------- */
export interface GoogleInfo {
  name: string; rating: number | null; reviews: number | null; hours: string[]; openNow: boolean | null; website: string | null; url: string | null;
  photos: { src: string; credit: string; href: string | null }[];
}
export async function googleSearch(text: string, near: Point): Promise<{ id: string; name: string; address: string }[]> {
  const { Place } = (await google.maps.importLibrary('places')) as google.maps.PlacesLibrary;
  const { places } = await Place.searchByText({ textQuery: text, fields: ['id', 'displayName', 'formattedAddress'], locationBias: { center: near, radius: 5000 }, maxResultCount: 5, language: 'es' });
  return places.map((p) => ({ id: p.id, name: p.displayName ?? '', address: p.formattedAddress ?? '' }));
}
export async function googleInfo(id: string): Promise<GoogleInfo> {
  const { Place } = (await google.maps.importLibrary('places')) as google.maps.PlacesLibrary;
  const p = new Place({ id, requestedLanguage: 'es' });
  await p.fetchFields({ fields: ['displayName', 'rating', 'userRatingCount', 'regularOpeningHours', 'utcOffsetMinutes', 'businessStatus', 'websiteURI', 'googleMapsURI', 'photos'] });
  return {
    name: p.displayName ?? '', rating: p.rating ?? null, reviews: p.userRatingCount ?? null, hours: p.regularOpeningHours?.weekdayDescriptions ?? [],
    openNow: (await p.isOpen().catch(() => undefined)) ?? null, website: p.websiteURI ?? null, url: p.googleMapsURI ?? null,
    photos: (p.photos ?? []).slice(0, 4).map((f) => ({
      src: f.getURI({ maxWidth: 480 }), credit: f.authorAttributions.map((a) => a.displayName).join(', '), href: f.authorAttributions[0]?.uri ?? null,
    })),
  };
}
