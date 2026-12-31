import { GOOGLE_API_KEY, GOOGLE_CLIENT_ID } from '../config';
import { currentToken } from './googleAuth';

let loading: Promise<void> | null = null;
export const loadPicker = () => (loading ??= new Promise<void>((ok, no) => {
  const s = document.createElement('script');
  const bad = () => { loading = null; s.remove(); no(new Error('No se pudo abrir la ventana de Google.')); };
  s.src = 'https://apis.google.com/js/api.js';
  s.onload = () => (window as any).gapi.load('picker', { callback: ok, onerror: bad });
  s.onerror = bad;
  document.head.append(s);
}));

/** Appia no ve el Drive de nadie: cada persona autoriza estos archivos una vez. Devuelve false si se cierra. */
export async function pickFiles(ids: string[]): Promise<boolean> {
  await loadPicker();
  const P = (window as any).google.picker;
  return new Promise((ok) => {
    const view = new P.DocsView(P.ViewId.DOCS).setFileIds(ids.join(','));
    const b = new P.PickerBuilder().setAppId(GOOGLE_CLIENT_ID.split('-')[0]).setOAuthToken(currentToken()).setOrigin(location.origin).setLocale('es')
      .setTitle('Marca los dos archivos del viaje').enableFeature(P.Feature.MULTISELECT_ENABLED).addView(view)
      .setCallback((d: { action: string }) => { if (d.action === 'picked') ok(true); else if (d.action === 'cancel') ok(false); });
    if (GOOGLE_API_KEY) b.setDeveloperKey(GOOGLE_API_KEY);
    b.build().setVisible(true);
  });
}
