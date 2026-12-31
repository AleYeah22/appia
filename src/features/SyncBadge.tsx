import { useEffect, useState } from 'react';
import { ask, fail, Modal } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { connect, disconnect, syncNow, useSyncState } from '../sync/controller';
import { isHour12 } from '../domain/format';
import { describeSync } from '../sync/status';

const ICON = { local: 'drive', offline: 'cloudOff', running: 'sync', expired: 'login', error: 'cloudAlert', pending: 'cloudUp', synced: 'cloudCheck' };
const confirmSwitch = (from: string, to: string) => ask('¿Cambiar de cuenta?',
  `Este dispositivo se sincronizaba con ${from}. Si continúas, sus viajes se combinarán con los del Drive de ${to}.`, 'Combinar con esta cuenta');
export const connectDrive = () => connect(confirmSwitch).catch(fail);

function useNow() {
  const [now, set] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => set(Date.now()), 15000); return () => clearInterval(t); }, []);
  return now;
}
export function SyncBadge() {
  const s = useSyncState();
  const now = useNow();
  const [open, setOpen] = useState(false);
  const d = describeSync(s, Math.max(now, s.lastSync ?? 0));
  return (
    <>
      <button type="button" className={`sync sync-${d.kind}`} data-testid="sync" onClick={() => (d.kind === 'expired' ? connectDrive() : setOpen(true))} title={`${d.title}${d.detail ? ` · ${d.detail}` : ''}`}>
        <Icon name={ICON[d.kind]} />
        <span className="sync-text" aria-live="polite"><strong>{d.title}</strong>{d.detail && <small>{d.detail}</small>}</span>
      </button>
      {open && <Modal title="Guardado y sincronización" onClose={() => setOpen(false)}><SyncPanel /></Modal>}
    </>
  );
}
export function SyncPanel() {
  const s = useSyncState();
  const now = useNow();
  const d = describeSync(s, Math.max(now, s.lastSync ?? 0));
  return (
    <div className="stack">
      <p className={`sync-line sync-${d.kind}`}><Icon name={ICON[d.kind]} /> <strong>{d.title}</strong></p>
      {s.error && <p className="error-text">{s.error}</p>}
      <dl className="facts">
        <dt>Cuenta</dt><dd>{s.account ?? 'Ninguna'}</dd>
        <dt>Última sincronización</dt><dd>{s.lastSync ? new Date(s.lastSync).toLocaleString('es', { dateStyle: 'long', timeStyle: 'short', hour12: isHour12() }) : 'Todavía ninguna'}</dd>
        <dt>Cambios sin subir</dt><dd>{s.account ? s.pending : 'No aplica sin cuenta'}</dd>
      </dl>
      <p className="muted">Todo se guarda primero en este dispositivo. Con Drive conectado, se copia a la carpeta «Appia» de tu cuenta mientras la aplicación está abierta. Appia solo puede ver los archivos que ella misma creó y los de viajes compartidos que tú autorices.</p>
      {!s.configured && <p className="note">Falta configurar el acceso a Google. Mientras tanto puedes pasar viajes entre dispositivos con Exportar e Importar.</p>}
      <div className="row">
        {s.configured && !s.hasToken && <button type="button" className="btn primary" onClick={connectDrive} disabled={!s.online}><Icon name="login" /> {s.account ? 'Reconectar con Google' : 'Conectar Google Drive'}</button>}
        {s.account && s.hasToken && <button type="button" className="btn primary" onClick={() => void syncNow()} disabled={s.running || !s.online}><Icon name="sync" /> {s.error ? 'Reintentar' : 'Sincronizar ahora'}</button>}
        {s.account && <button type="button" className="btn" onClick={() => void disconnect()}>Desconectar</button>}
      </div>
    </div>
  );
}
