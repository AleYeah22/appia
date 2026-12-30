import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Point } from '../domain/geo';
import { IconButton } from '../ui/kit';
import { Icon } from '../ui/Icon';
import type { BaseLayer, LineSpec, MapAdapter, MarkerSpec } from './types';
import { setMapPrefs, useMapPrefs, usingGoogle } from './settings';
import { createGoogleMap, onGoogleFailure } from './googleAdapter';

interface Props {
  markers: MarkerSpec[]; lines: LineSpec[]; user?: Point | null; onMarker(id: string): void; onClick?(p: Point): void; onDrag?(id: string, p: Point): void; onLine?(id: string, p: Point): void;
  handle?: RefObject<MapAdapter | null>; fitKey: string; picking?: boolean;
}
/** Une React con el adaptador activo. Encuadra todo al abrir o cuando cambia `fitKey`. */
export function MapCanvas({ markers, lines, user = null, onMarker, onClick, onDrag, onLine, handle, fitKey, picking }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const prefs = useMapPrefs();
  const google = usingGoogle(prefs);
  const [adapter, setAdapter] = useState<MapAdapter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [base, setBase] = useState<BaseLayer>('map');
  const events = useRef({ onMarker, onClick, onDrag, onLine });
  events.current = { onMarker, onClick, onDrag, onLine };
  const fitted = useRef('');

  useEffect(() => {
    let dead = false, made: MapAdapter | null = null;
    const el = document.createElement('div');
    el.className = 'map-el';
    box.current!.append(el);
    setError(null);
    const ev = { onMarker: (id: string) => events.current.onMarker(id), onClick: (p: Point) => events.current.onClick?.(p), onDrag: (id: string, p: Point) => events.current.onDrag?.(id, p), onLine: (id: string, p: Point) => (events.current.onLine ? events.current.onLine(id, p) : events.current.onClick?.(p)) };
    const start: Point = { lat: -15, lng: -30 };
    (async () => {
      made = google
        ? await createGoogleMap(prefs.googleKey, el, start, 3, ev)
        : await (await import('./openAdapter')).createOpenMap(el, start, 2, ev);
      if (dead) return made.destroy();
      fitted.current = '';
      setAdapter(made);
      if (handle) handle.current = made;
    })().catch(() => {
      if (!dead) setError(navigator.onLine ? 'No se pudo cargar el mapa.' : 'El mapa necesita internet la primera vez. Tus datos siguen disponibles.');
    });
    const off = google ? onGoogleFailure((m) => setError(m)) : undefined;
    return () => { dead = true; off?.(); made?.destroy(); el.remove(); setAdapter(null); if (handle) handle.current = null; };
  }, [google, prefs.googleKey, attempt]);

  useEffect(() => {
    if (!error || google) return;
    const retry = () => setAttempt((n) => n + 1);
    addEventListener('online', retry);
    return () => removeEventListener('online', retry);
  }, [error, google]);

  useEffect(() => { adapter?.setMarkers(markers); }, [adapter, markers]);
  useEffect(() => { adapter?.setLines(lines); }, [adapter, lines]);
  useEffect(() => { adapter?.setUser(user); }, [adapter, user]);
  useEffect(() => { adapter?.setBase(base); }, [adapter, base]);
  useEffect(() => {
    if (!adapter || !markers.length || fitted.current === fitKey) return;
    fitted.current = fitKey;
    adapter.fit(markers);
  }, [adapter, markers, fitKey]);

  return (
    <div className={`map ${picking ? 'picking' : ''}`} ref={box} data-map-ready={!!adapter}>
      <div className="map-tools">
        <IconButton icon="satellite" label={google ? 'Vista satelital' : 'Vista satelital (detalle medio, imágenes de 2016)'} active={base === 'satellite'} onClick={() => setBase(base === 'map' ? 'satellite' : 'map')} />
        <IconButton icon="locate" label="Ver todo" onClick={() => adapter?.fit(markers)} disabled={!markers.length} />
      </div>
      {error && (
        <div className="map-error" role="alert">
          <Icon name="map" size={28} /><p>{error}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Reintentar</button>
          {google && <button type="button" className="btn" onClick={() => setMapPrefs({ provider: 'open' })}>Usar el mapa abierto</button>}
        </div>
      )}
    </div>
  );
}
