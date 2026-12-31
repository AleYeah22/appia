import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, duplicateTrip } from '../db/db';
import type { Trip, TripLink } from '../domain/types';
import { inviteUrl, invitationAccess, joinTrip, leaveTrip, removeMember, shareTrip, tripMembers, useSyncState } from '../sync/controller';
import type { Member } from '../sync/driveClient';
import { loadPicker, pickFiles } from '../sync/picker';
import { ask, fail, IconButton, Modal, toast } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { go } from '../ui/router';
import { connectDrive } from './SyncBadge';

const NONE = new Map<string, TripLink>();
export const useLinks = () => useLiveQuery(async () => new Map(((await db.entities.where('kind').equals('link').toArray()) as TripLink[]).filter((l) => !l.deletedAt).map((l) => [l.sharedId, l])), []) ?? NONE;

export async function leaveFlow(trip: Trip) {
  if (!(await ask(`¿Salir de «${trip.name}»?`, 'Dejará de aparecer en tus dispositivos. Para los demás no cambia nada, y puedes volver con el mismo enlace mientras sigas invitado.', 'Salir'))) return;
  try { await leaveTrip(trip.id); go(); toast('Saliste del viaje.'); } catch (e) { fail(e); }
}
/** Aviso cuando el dueño dejó de compartir. Lo guardado no se borra solo. */
export function LostNotice({ trip }: { trip: Trip }) {
  const lost = useLiveQuery(async () => !!(await db.remote.get(trip.id))?.lost, [trip.id]);
  if (!lost) return null;
  return (
    <div className="note stack tight"><span>Ya no tienes acceso a este viaje compartido. Ves lo último que se guardó aquí, y tus cambios no les llegan a los demás.</span>
      <div className="row"><button type="button" className="btn" onClick={() => duplicateTrip(trip.id).then((id) => { go('viaje', id); toast('Se guardó una copia tuya.'); }).catch(fail)}>Guardar una copia mía</button>
        <button type="button" className="btn" onClick={() => void leaveFlow(trip)}>Quitar de mis viajes</button></div></div>
  );
}
function ConnectFirst({ text }: { text: string }) {
  const s = useSyncState();
  if (!s.configured) return <p className="note">Falta configurar el acceso a Google en esta página.</p>;
  return <><p>{text}</p><button type="button" className="btn primary" disabled={!s.online} onClick={() => void connectDrive()}><Icon name="login" /> {s.account ? 'Reconectar con Google' : 'Conectar Google Drive'}</button>{!s.online && <p className="muted">Necesitas internet.</p>}</>;
}

export function ShareDialog({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const s = useSyncState();
  const link = useLinks().get(trip.id);
  return (
    <Modal title="Compartir viaje" onClose={onClose}><div className="stack">
      {link && !link.owner ? <><p>Este viaje es de <strong>{link.ownerName || 'otra persona'}</strong>. Puedes editarlo todo; solo su dueño puede invitar a más gente.</p>
        <button type="button" className="btn danger" onClick={() => void leaveFlow(trip)}>Salir del viaje</button></>
        : !s.account || !s.hasToken ? <ConnectFirst text="Para editar un viaje entre varias personas, primero conecta tu Google Drive." />
          : <Owner trip={trip} link={link} />}
    </div></Modal>
  );
}
function Owner({ trip, link }: { trip: Trip; link?: TripLink }) {
  const [email, setEmail] = useState(''), [busy, setBusy] = useState(false), [members, setMembers] = useState<Member[] | null>(null);
  const load = () => tripMembers(trip.id).then(setMembers).catch(fail);
  useEffect(() => { void load(); }, [link?.id]);
  const url = link && inviteUrl(link);
  return (
    <>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try { await shareTrip(trip, email.trim()); toast(`Invitación enviada a ${email.trim()}.`); setEmail(''); await load(); } catch (x) { fail(x); } finally { setBusy(false); }
      }}>
        <div className="field"><label htmlFor="sh-mail">Correo de Google de la otra persona</label><input id="sh-mail" type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <button className="btn primary" disabled={busy}><Icon name="users" /> {busy ? 'Invitando…' : 'Invitar a editar'}</button>
      </form>
      {url && !!members?.length && <div className="field"><label htmlFor="sh-url">Enlace para las personas invitadas</label>
        <div className="invite-link"><input id="sh-url" readOnly value={url} onFocus={(e) => e.target.select()} /><button type="button" className="btn" onClick={() => navigator.clipboard.writeText(url).then(() => toast('Enlace copiado.')).catch(() => fail(new Error('No se pudo copiar. Selecciónalo y cópialo a mano.')))}><Icon name="copy" /> Copiar</button></div>
        <div className="hint">Solo funciona con los correos que invitaste. También les llega por correo.</div></div>}
      {!!members?.length && <section><h3>Pueden editar</h3><ul className="list">{members.map((m) => <li key={m.id}><div className="list-row"><Icon name="users" /><span><strong>{m.name || m.email}</strong>{m.name && <small>{m.email}</small>}</span>
        <IconButton icon="trash" danger label={`Quitar a ${m.name || m.email}`} onClick={async () => {
          if (!(await ask(`¿Quitar a ${m.name || m.email}?`, 'No recibirá más cambios ni podrá editar. Conserva lo que ya tenga guardado en su dispositivo.', 'Quitar'))) return;
          try { await removeMember(trip.id, m.id); await load(); } catch (x) { fail(x); }
        }} /></div></li>)}</ul></section>}
      <p className="muted">Se comparte el viaje completo: lugares, días, notas, fotos y gastos. Con Appia abierta y conectada, los cambios de cada uno llegan en unos segundos. Si dos personas cambian lo mismo a la vez, queda lo último y lo anterior puede recuperarse en Ajustes.</p>
    </>
  );
}

/** Pantalla a la que lleva el enlace de invitación. */
export function Join({ fileId, photosId }: { fileId: string; photosId: string }) {
  const s = useSyncState();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ready = !!s.account && s.hasToken;
  // Se carga antes para que la ventana aparezca enseguida.
  useEffect(() => { if (ready) loadPicker().catch(() => {}); }, [ready]);
  if (![fileId, photosId].every((x) => /^[\w-]{1,120}$/.test(x))) return <main className="settings"><p className="note">Este enlace está incompleto. Pide que te lo envíen de nuevo.</p></main>;
  const open = async () => {
    setBusy(true); setError('');
    try {
      let a = await invitationAccess(fileId, photosId);
      if ((!a.trip || !a.photos) && (await pickFiles([fileId, photosId]))) a = await invitationAccess(fileId, photosId);
      if (!a.trip) { setError(`No se pudo abrir el viaje. Comprueba que ${s.account} sea la cuenta invitada y marca los dos archivos en la ventana de Google.`); return; }
      const id = await joinTrip(fileId, photosId);
      if (!a.photos) toast('El viaje se abrió sin sus fotos. Para verlas, abre otra vez el enlace y marca también el archivo de fotos.', { error: true });
      go('viaje', id);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="home">
      <header className="topbar"><IconButton icon="chevLeft" label="Mis viajes" onClick={() => go()} /><span className="brand">Appia</span></header>
      <main className="settings"><section className="stack join"><h1>Te invitaron a un viaje</h1>
        {!ready ? <ConnectFirst text="Conecta la cuenta de Google a la que llegó la invitación." />
          : <><p>Google te pedirá confirmar los archivos del viaje. <strong>Marca los dos</strong> y toca Seleccionar. Es solo la primera vez.</p>
            <button type="button" className="btn primary" disabled={busy} onClick={() => void open()}><Icon name="users" /> {busy ? 'Abriendo…' : 'Abrir el viaje'}</button><p className="muted">Cuenta conectada: {s.account}</p></>}
        {error && <p className="error-text" role="alert">{error}</p>}
      </section></main>
    </div>
  );
}
