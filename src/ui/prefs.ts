import { useSyncExternalStore } from 'react';
import { isHour12, setHour12 } from '../domain/format';
const KEY = 'appia-hour12';
const subs = new Set<() => void>();
setHour12(globalThis.localStorage?.getItem(KEY) === '1');
export function chooseHour12(v: boolean) { setHour12(v); localStorage.setItem(KEY, v ? '1' : '0'); subs.forEach((f) => f()); }
export const useHour12 = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, isHour12);
