import { useSyncExternalStore } from 'react';
import type { Provider } from './types';

/** Preferencias de este dispositivo. No se sincronizan ni se exportan: la clave de Google queda aquí. */
interface Prefs { googleKey: string; provider: Provider }
const KEY = 'ad-iter-map';
const read = (): Prefs => {
  try { return { googleKey: '', provider: 'open', ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { googleKey: '', provider: 'open' }; }
};
let prefs = read();
const subs = new Set<() => void>();
export function setMapPrefs(p: Partial<Prefs>) {
  prefs = { ...prefs, ...p };
  localStorage.setItem(KEY, JSON.stringify(prefs));
  subs.forEach((f) => f());
}
export const useMapPrefs = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => prefs);
export const usingGoogle = (p: Prefs) => p.provider === 'google' && !!p.googleKey;
