import {
  AttributionControl, LngLatBounds, Map as MlMap, Marker, NavigationControl, ScaleControl, setWorkerUrl, type GeoJSONSource, type StyleSpecification,
} from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Point } from '../domain/geo';
import { markerElement, markerKey, userElement, type BaseLayer, type LineSpec, type MapAdapter, type MapEvents, type MarkerSpec } from './types';

setWorkerUrl(workerUrl);
const STYLE = 'https://tiles.openfreemap.org/styles/liberty';
// Sentinel-2 de 2016: la edición con licencia CC BY 4.0. Las posteriores no permiten uso comercial.
const SAT = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg';
const SAT_CREDIT = '<a href="https://cloudless.eox.at">EOxCloudless</a> by EOX IT Services GmbH (contiene datos Copernicus Sentinel 2016 modificados), CC BY 4.0';

async function loadStyle(): Promise<StyleSpecification> {
  const r = await fetch(STYLE);
  if (!r.ok) throw new Error('mapa no disponible');
  const s = (await r.json()) as StyleSpecification;
  s.sources.satellite = { type: 'raster', tiles: [SAT], tileSize: 256, maxzoom: 14, attribution: SAT_CREDIT };
  s.sources.lines = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
  const out: StyleSpecification['layers'] = [];
  let placedSat = false, placedLines = false;
  const line = (id: string, dashed: boolean, casing: boolean) => ({
    id, type: 'line' as const, source: 'lines', filter: ['all', ['==', ['get', 'dashed'], dashed], ['==', ['get', 'highlight'], false]] as never,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: { 'line-color': (casing ? '#ffffff' : ['get', 'color']) as string, 'line-width': casing ? 7.5 : 4.5, ...(dashed && { 'line-dasharray': [0.2, 1.8] }) },
  });
  const addLines = () => out.push(
    { id: 'lines-highlight', type: 'line', source: 'lines', filter: ['==', ['get', 'highlight'], true], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#f4b41a', 'line-width': 15 } }, line('lines-casing', false, true), line('lines', false, false), line('lines-dashed', true, false),
  );
  for (const l of s.layers) {
    if (!placedSat && l.id.startsWith('tunnel')) { out.push({ id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: 'none' } }); placedSat = true; }
    if (!placedLines && l.id === 'waterway_line_label') { addLines(); placedLines = true; }
    // Nombres en español cuando existen; si no, el nombre local.
    if (l.type === 'symbol' && JSON.stringify(l.layout?.['text-field'] ?? '').includes('name:latin')) {
      l.layout!['text-field'] = ['coalesce', ['get', 'name:es'], ['get', 'name']];
    }
    out.push(l);
  }
  // Si el estilo cambia sus nombres de capa, las rutas se dibujan igual.
  if (!placedLines) addLines();
  s.layers = out;
  return s;
}

export async function createOpenMap(el: HTMLElement, center: Point, zoom: number, ev: MapEvents): Promise<MapAdapter> {
  const style = await loadStyle();
  const map = new MlMap({ container: el, style, center: [center.lng, center.lat], zoom, attributionControl: false, dragRotate: false });
  map.touchZoomRotate.disableRotation();
  map.addControl(new AttributionControl({ compact: true }));
  map.addControl(new NavigationControl({ showCompass: false }), 'bottom-right');
  map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
  const pick = ['lines', 'lines-dashed', 'lines-highlight'];
  const lineAt = (pt: { x: number; y: number }) => (map.getLayer('lines') ? map.queryRenderedFeatures([[pt.x - 6, pt.y - 6], [pt.x + 6, pt.y + 6]], { layers: pick })[0] : undefined);
  map.on('click', (e) => {
    const p = { lat: e.lngLat.lat, lng: e.lngLat.lng }, hit = lineAt(e.point);
    if (hit) ev.onLine(String(hit.properties.id), p); else ev.onClick(p);
  });
  map.on('mousemove', (e) => { map.getCanvas().style.cursor = lineAt(e.point) ? 'pointer' : ''; });
  const ro = new ResizeObserver(() => map.resize());
  ro.observe(el);
  let loaded = false, lines: LineSpec[] = [], base: BaseLayer = 'map', user: Marker | undefined;
  const markers = new Map<string, { key: string; m: Marker }>();
  const drawLines = () => {
    if (!loaded) return;
    map.getSource<GeoJSONSource>('lines')?.setData({
      type: 'FeatureCollection',
      features: lines.map((l) => ({ type: 'Feature', properties: { id: l.id, color: l.color, dashed: !!l.dashed, highlight: !!l.highlight }, geometry: { type: 'LineString', coordinates: l.points.map((p) => [p.lng, p.lat]) } })),
    });
  };
  const drawBase = () => {
    if (!loaded) return;
    if (map.getLayer('satellite')) map.setLayoutProperty('satellite', 'visibility', base === 'satellite' ? 'visible' : 'none');
    for (const id of ['building', 'building-3d']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', base === 'satellite' ? 'none' : 'visible');
  };
  map.on('load', () => { loaded = true; drawLines(); drawBase(); });
  return {
    setMarkers(list) {
      const keep = new Set(list.map((m) => m.id));
      for (const [id, x] of markers) if (!keep.has(id)) { x.m.remove(); markers.delete(id); }
      for (const s of list as MarkerSpec[]) {
        const key = markerKey(s), old = markers.get(s.id);
        if (old?.key === key) continue;
        old?.m.remove();
        const m = new Marker({ element: markerElement(s, () => ev.onMarker(s.id)), anchor: s.small ? 'center' : 'bottom', draggable: !!s.draggable }).setLngLat([s.lng, s.lat]).addTo(map);
        if (s.draggable) m.on('dragend', () => { const c = m.getLngLat(); ev.onDrag(s.id, { lat: c.lat, lng: c.lng }); });
        markers.set(s.id, { key, m });
      }
    },
    setLines(l) { lines = l; drawLines(); },
    setUser(p) {
      if (!p) { user?.remove(); user = undefined; return; }
      user ??= new Marker({ element: userElement() }).setLngLat([p.lng, p.lat]).addTo(map);
      user.setLngLat([p.lng, p.lat]);
    },
    setBase(b) { base = b; drawBase(); },
    fit(points) {
      if (!points.length) return;
      const b = new LngLatBounds();
      points.forEach((p) => b.extend([p.lng, p.lat]));
      const side = Math.min(60, el.clientWidth / 7);
      // Arriba queda libre el espacio del buscador y del propio marcador.
      map.fitBounds(b, { padding: { top: 105, bottom: 50, left: side, right: side }, maxZoom: 14, duration: 600 });
    },
    flyTo(p, z) { map.flyTo({ center: [p.lng, p.lat], zoom: z ?? Math.max(map.getZoom(), 13), duration: 800 }); },
    center() { const c = map.getCenter(); return { lat: c.lat, lng: c.lng }; },
    destroy() { ro.disconnect(); map.remove(); },
  };
}
