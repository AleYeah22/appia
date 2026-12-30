import { GOOGLE_CLIENT_ID } from '../config';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
interface TokenResponse { access_token?: string; expires_in?: number | string; scope?: string; error?: string; error_description?: string }
interface Gis {
  accounts: { oauth2: {
    initTokenClient(o: { client_id: string; scope: string; callback(r: TokenResponse): void; error_callback(e: { type: string }): void }):
      { requestAccessToken(o?: { prompt?: string; login_hint?: string }): void };
    revoke(token: string, done?: () => void): void;
  } };
}
declare global { interface Window { google?: any } }
const gis = () => window.google as Gis | undefined;

// El token solo vive en memoria: al recargar la página desaparece.
let token: { value: string; expires: number } | null = null;
let loading: Promise<void> | null = null;

export const currentToken = () => (token && token.expires > Date.now() ? token.value : null);
export const forgetToken = () => { token = null; };

/** Se carga por adelantado para que la ventana de Google se abra dentro del toque de la persona. */
export function loadGis(): Promise<void> {
  if (gis()?.accounts?.oauth2) return Promise.resolve();
  return (loading ??= new Promise<void>((ok, fail) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => ok();
    s.onerror = () => { loading = null; s.remove(); fail(new Error('No se pudo cargar el inicio de sesión de Google.')); };
    document.head.append(s);
  }));
}

export async function requestToken(hint?: string): Promise<string> {
  await loadGis();
  return new Promise((ok, fail) => {
    gis()!.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID, scope: SCOPE,
      callback: (r) => {
        if (!r.access_token) return fail(new Error(r.error === 'access_denied' ? 'No se concedió el permiso de Drive.' : r.error_description || 'Google rechazó el inicio de sesión.'));
        if (r.scope && !r.scope.split(' ').includes(SCOPE)) return fail(new Error('Falta marcar el permiso de Google Drive en la ventana de Google.'));
        // Un minuto de margen para no empezar una subida con el permiso a punto de vencer.
        token = { value: r.access_token, expires: Date.now() + (Number(r.expires_in ?? 3600) - 60) * 1000 };
        ok(token.value);
      },
      error_callback: (e) => fail(new Error(
        e.type === 'popup_failed_to_open' ? 'El navegador bloqueó la ventana de Google. Permite ventanas emergentes para esta página.'
          : e.type === 'popup_closed' ? 'Se cerró la ventana de Google antes de terminar.' : 'No se pudo iniciar sesión con Google.')),
    }).requestAccessToken({ prompt: hint ? '' : 'select_account', login_hint: hint });
  });
}
export function revoke() {
  const t = currentToken();
  forgetToken();
  if (t) gis()?.accounts.oauth2.revoke(t);
}
