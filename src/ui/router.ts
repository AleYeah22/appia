import { useSyncExternalStore } from 'react';
const parts = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
export const useRoute = () => {
  useSyncExternalStore((f) => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, () => location.hash);
  return parts();
};
export const go = (...p: string[]) => { location.hash = `/${p.map(encodeURIComponent).join('/')}`; };
