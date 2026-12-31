import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { create, db, duplicateTrip, orderEnd, patch, put, restore, sorted } from '../../db/db';
import type { Folder, Trip } from '../../domain/types';
import { formatDate } from '../../domain/format';
import { download, exportJson, fileName, importJson } from '../../export/exports';
import { ask, Empty, fail, Field, IconButton, Modal, Select, toast } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { go } from '../../ui/router';
import { addTrip, deleteWithUndo } from '../data';
import { SyncBadge } from '../SyncBadge';
import { leaveFlow, ShareDialog, useLinks } from '../Share';

export const pickFile = (accept: string) => new Promise<File | null>((ok) => {
  const i = document.createElement('input');
  i.type = 'file'; i.accept = accept;
  i.onchange = () => ok(i.files?.[0] ?? null);
  i.oncancel = () => ok(null);
  i.click();
});
export async function importFlow() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  try {
    const names = await importJson(await f.text());
    toast(names.length === 1 ? `Se importó «${names[0]}».` : `Se importaron ${names.length} viajes.`);
  } catch (e) { fail(e); }
}
const range = (t: Trip) => {
  const o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  return [t.startDate, t.endDate].filter(Boolean).map((d) => formatDate(d, o)).join(' – ') || 'Sin fechas';
};

export function Home() {
  const q = useLiveQuery(async () => {
    const list = await db.entities.where('kind').anyOf('trip', 'folder').toArray();
    const counts = new Map<string, number>();
    await db.entities.where('kind').equals('place').each((p) => { if (p.kind === 'place' && !p.deletedAt) counts.set(p.tripId, (counts.get(p.tripId) ?? 0) + 1); });
    const trips = list.filter((e): e is Trip => e.kind === 'trip').sort((a, b) => (a.startDate || '9') < (b.startDate || '9') ? -1 : 1);
    return { trips, counts, folders: sorted(list.filter((e): e is Folder => e.kind === 'folder' && !e.deletedAt)) };
  }, []);
  const [view, setView] = useState<'active' | 'archived' | 'trash'>('active');
  const [form, setForm] = useState<{ folderId: string | null } | null>(null);
  const [edit, setEdit] = useState<Trip | null>(null);
  const [share, setShare] = useState<Trip | null>(null);
  const links = useLinks();
  if (!q) return null;
  const { folders, counts } = q;
  const folderIds = new Set(folders.map((f) => f.id));
  const shown = q.trips.filter((t) => (view === 'trash' ? t.deletedAt : !t.deletedAt && t.archived === (view === 'archived')));
  const newFolder = (parentId: string | null) => create('folder', { name: 'Nueva carpeta', parentId, order: orderEnd(folders) });

  const card = (t: Trip) => { const link = links.get(t.id), guest = !!link && !link.owner; return (
    <article key={t.id} className="trip-card">
      <button type="button" className="trip-open" disabled={!!t.deletedAt} onClick={() => go('viaje', t.id)}>
        <h3>{t.name}</h3>
        <span className="muted">{range(t)} · {counts.get(t.id) ?? 0} {counts.get(t.id) === 1 ? 'lugar' : 'lugares'}</span>
        {link && <span className="shared-tag"><Icon name="users" size={14} /> {guest ? `Compartido por ${link.ownerName || 'otra persona'}` : 'Compartido'}</span>}
        {t.description && <p>{t.description}</p>}
      </button>
      <div className="trip-actions">
        {t.deletedAt ? <button type="button" className="btn" onClick={() => void restore([t.id])}><Icon name="undo" /> Recuperar</button> : <>
          <button type="button" className="btn" onClick={() => go('en-viaje', t.id)}><Icon name="phone" /> En viaje</button>
          <span className="spacer" />
          <IconButton icon="users" label={`Compartir ${t.name}`} onClick={() => setShare(t)} />
          <IconButton icon="edit" label={`Editar ${t.name}`} onClick={() => setEdit(t)} />
          <IconButton icon="copy" label={`Duplicar ${t.name}`} onClick={() => duplicateTrip(t.id).then(() => toast('Viaje duplicado, sin gastos ni visitas marcadas.')).catch(fail)} />
          <IconButton icon="download" label={`Exportar ${t.name}`} onClick={() => exportJson([t.id]).then((j) => download(`${fileName(t.name)}.appia.json`, j, 'application/json')).catch(fail)} />
          {!guest && <IconButton icon={t.archived ? 'unarchive' : 'archive'} label={`${t.archived ? 'Desarchivar' : 'Archivar'} ${t.name}`} onClick={() => void patch('trip', t.id, { archived: !t.archived })} />}
          {guest ? <IconButton icon="trash" danger label={`Salir de ${t.name}`} onClick={() => void leaveFlow(t)} />
            : <IconButton icon="trash" danger label={`Eliminar ${t.name}`} onClick={async () => {
              if (link && !(await ask('¿Eliminar para todos?', 'Este viaje está compartido: también desaparecerá para las personas invitadas.', 'Eliminar'))) return;
              await deleteWithUndo(null, t.id, `«${t.name}» se movió a la papelera.`);
            }} />}
        </>}
      </div>
    </article>
  ); };
  const folder = (f: Folder, depth: number) => (
    <details key={f.id} open className="folder" style={{ marginLeft: depth ? 20 : 0 }}>
      <summary><Icon name="folder" /><FolderName f={f} /><span className="spacer" />
        <IconButton icon="plus" label={`Nuevo viaje en ${f.name}`} onClick={() => setForm({ folderId: f.id })} />
        <IconButton icon="folderPlus" label={`Nueva subcarpeta en ${f.name}`} onClick={() => void newFolder(f.id)} />
        <IconButton icon="trash" danger label={`Eliminar carpeta ${f.name}`} onClick={async () => {
          // El contenido sube un nivel: borrar una carpeta no borra viajes.
          await put([...q.trips.filter((t) => t.folderId === f.id).map((t) => ({ ...t, folderId: f.parentId })), ...folders.filter((x) => x.parentId === f.id).map((x) => ({ ...x, parentId: f.parentId }))]);
          await deleteWithUndo(null, f.id, 'Carpeta eliminada. Sus viajes se conservan.');
        }} />
      </summary>
      {folders.filter((x) => x.parentId === f.id).map((x) => folder(x, depth + 1))}
      <div className="trip-grid">{shown.filter((t) => t.folderId === f.id).map(card)}</div>
      {!shown.some((t) => t.folderId === f.id) && !folders.some((x) => x.parentId === f.id) && <p className="muted pad">Carpeta vacía.</p>}
    </details>
  );
  const loose = shown.filter((t) => !t.folderId || !folderIds.has(t.folderId));
  return (
    <div className="home">
      <header className="topbar"><img src="./icon.svg" alt="" width="30" height="30" /><span className="brand">Appia</span><span className="spacer" /><SyncBadge /><IconButton icon="settings" label="Ajustes" onClick={() => go('ajustes')} /></header>
      <main>
        <div className="home-head">
          <h1>Tus viajes</h1>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => setForm({ folderId: null })}><Icon name="plus" /> Nuevo viaje</button>
            <button type="button" className="btn" onClick={() => void newFolder(null)}><Icon name="folderPlus" /> Carpeta</button>
            <button type="button" className="btn" onClick={() => void importFlow()}><Icon name="upload" /> Importar</button>
          </div>
        </div>
        <div className="tabs" role="tablist">
          {([['active', 'Activos'], ['archived', 'Archivados'], ['trash', 'Papelera']] as const).map(([k, l]) => <button type="button" role="tab" aria-selected={view === k} key={k} onClick={() => setView(k)}>{l}</button>)}
        </div>
        {view === 'active' ? <>
          {folders.filter((f) => !f.parentId || !folderIds.has(f.parentId)).map((f) => folder(f, 0))}
          <div className="trip-grid">{loose.map(card)}</div>
          {!shown.length && !folders.length && <Empty icon="route" title="Empieza por un viaje">Ponle nombre y fechas. Después busca lugares en el mapa y repártelos por días.</Empty>}
        </> : <>
          <div className="trip-grid">{shown.map(card)}</div>
          {!shown.length && <Empty icon={view === 'trash' ? 'trash' : 'archive'} title={view === 'trash' ? 'La papelera está vacía' : 'No hay viajes archivados'} />}
        </>}
      </main>
      <footer className="home-foot">
        <p>Appia sirve para planificar viajes sobre el mapa, organizarlos por días y consultarlos sin internet. Si conectas Google Drive, guarda ahí una copia para usarla en tus otros dispositivos.</p>
        <p>Hecha por <a href="https://github.com/AleYeah22" target="_blank" rel="noreferrer">AleYeah22</a> · <a href="https://github.com/AleYeah22/appia" target="_blank" rel="noreferrer">Código abierto</a> · <a href="privacidad.html">Política de Privacidad</a></p>
      </footer>
      {form && <NewTrip folderId={form.folderId} onClose={() => setForm(null)} />}
      {share && <ShareDialog trip={share} onClose={() => setShare(null)} />}
      {edit && <TripForm trip={edit} folders={folders} onClose={() => setEdit(null)} />}
    </div>
  );
}
function FolderName({ f }: { f: Folder }) {
  return <span className="folder-name" onClick={(e) => e.preventDefault()} onKeyUp={(e) => { if (e.key === ' ') e.preventDefault(); }}><Field hideLabel label="Nombre de la carpeta" value={f.name} onSave={(name) => name.trim() && void patch('folder', f.id, { name: name.trim() })} /></span>;
}
export function NewTrip({ folderId, onClose }: { folderId: string | null; onClose: () => void }) {
  const [v, set] = useState({ name: '', start: '', end: '', description: '' });
  const bad = !!v.start && !!v.end && v.end < v.start;
  return (
    <Modal title="Nuevo viaje" onClose={onClose}>
      <form className="stack" onSubmit={async (e) => {
        e.preventDefault();
        if (!v.name.trim() || bad) return;
        try { go('viaje', await addTrip(v.name.trim(), folderId, v.start, v.end, v.description.trim())); } catch (x) { fail(x); }
      }}>
        <div className="field"><label htmlFor="nt-name">Nombre</label><input id="nt-name" autoFocus required placeholder="Norte argentino" value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} /></div>
        <div className="cols">
          <div className="field"><label htmlFor="nt-start">Desde</label><input id="nt-start" type="date" value={v.start} onChange={(e) => set({ ...v, start: e.target.value })} /></div>
          <div className="field"><label htmlFor="nt-end">Hasta</label><input id="nt-end" type="date" min={v.start} value={v.end} onChange={(e) => set({ ...v, end: e.target.value })} /></div>
        </div>
        {bad && <p className="error-text">La fecha final es anterior a la inicial.</p>}
        <div className="field"><label htmlFor="nt-desc">Descripción</label><textarea id="nt-desc" rows={2} value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} /></div>
        <p className="muted">Se crea un día por cada fecha del viaje (hasta 60).</p>
        <footer><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary">Crear viaje</button></footer>
      </form>
    </Modal>
  );
}
export function TripForm({ trip, folders, onClose }: { trip: Trip; folders: Folder[]; onClose: () => void }) {
  const t = (useLiveQuery(() => db.entities.get(trip.id), [trip.id]) as Trip | undefined) ?? trip;
  const link = useLinks().get(t.id);
  const save = (x: Partial<Trip>) => void patch('trip', t.id, x);
  return (
    <Modal title="Datos del viaje" onClose={onClose}>
      <div className="stack">
        <Field label="Nombre" value={t.name} onSave={(name) => name.trim() && save({ name: name.trim() })} />
        <Field label="Descripción" multiline value={t.description} onSave={(description) => save({ description })} />
        <div className="cols"><Field label="Desde" type="date" value={t.startDate} onSave={(startDate) => save({ startDate })} /><Field label="Hasta" type="date" value={t.endDate} onSave={(endDate) => save({ endDate })} /></div>
        <p className="muted">Cambiar estas fechas no mueve los días ya creados: cada día tiene la suya.</p>
        <div className="cols">
          {/* Las carpetas son de cada persona. */}
          {(!link || link.owner) && <Select label="Carpeta" value={t.folderId ?? ''} onChange={(v) => save({ folderId: v || null })}><option value="">Ninguna</option>{folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}
          <Field label="Moneda habitual" value={t.currency} onSave={(c) => c.trim() && save({ currency: c.trim().toUpperCase().slice(0, 5) })} />
        </div>
        <footer><button type="button" className="btn primary" onClick={onClose}>Listo</button></footer>
      </div>
    </Modal>
  );
}
