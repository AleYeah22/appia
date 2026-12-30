import type { Point } from '../domain/geo';
import { iconSvg } from '../ui/Icon';

export type Provider = 'open' | 'google';
export type BaseLayer = 'map' | 'satellite';
export interface MarkerSpec extends Point { id: string; name: string; color: string; icon: string; badge?: string; selected?: boolean; dim?: boolean; visited?: boolean; draggable?: boolean; small?: boolean }
export interface LineSpec { id: string; points: Point[]; color: string; dashed?: boolean; highlight?: boolean }
export interface MapEvents { onMarker(id: string): void; onClick(p: Point): void; onDrag(id: string, p: Point): void; onLine(id: string, p: Point): void }
/** Contrato común: el resto de la aplicación no sabe qué mapa hay debajo. */
export interface MapAdapter {
  setMarkers(list: MarkerSpec[]): void;
  setLines(list: LineSpec[]): void;
  setUser(p: Point | null): void;
  setBase(b: BaseLayer): void;
  fit(points: Point[]): void;
  flyTo(p: Point, zoom?: number): void;
  center(): Point;
  destroy(): void;
}
export const markerKey = (m: MarkerSpec) => [m.lat, m.lng, m.name, m.color, m.icon, m.badge, m.selected, m.dim, m.visited, m.draggable, m.small].join('|');
export function markerElement(m: MarkerSpec, onClick: () => void): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `marker${m.selected ? ' selected' : ''}${m.dim ? ' dim' : ''}${m.visited ? ' visited' : ''}${m.small ? ' small' : ''}`;
  el.setAttribute('aria-label', m.name);
  el.title = m.name;
  const pin = document.createElement('span');
  pin.className = 'pin';
  pin.style.background = m.color;
  pin.innerHTML = iconSvg(m.icon);
  el.append(pin);
  if (m.badge) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = m.badge; el.append(b); }
  el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return el;
}
export function userElement(): HTMLElement {
  const el = document.createElement('div');
  el.className = 'user-dot';
  el.title = 'Tu ubicación';
  return el;
}
