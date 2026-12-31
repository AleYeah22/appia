/** El Client ID de OAuth es público por diseño: solo funciona desde los orígenes autorizados en Google Cloud. */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
/** Clave pública para la ventana de selección de Google. Se limita por sitio en Google Cloud. */
export const GOOGLE_API_KEY: string = import.meta.env.VITE_GOOGLE_API_KEY ?? '';
export const DRIVE_FOLDER = 'Appia';
