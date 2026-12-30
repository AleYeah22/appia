import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, patch, remove, restore } from '../../db/db';
import type { Day, Photo, Place, PlaceField, Trust } from '../../domain/types';
import { safeUrl } from '../../domain/format';
import { placeLink } from '../../export/exports';
import { osmDetails, photoIdeas, type PhotoIdea, type Suggestion } from '../../services/open';
import { useMapPrefs, usingGoogle } from '../../map/settings';
import { googleInfo, googleSearch, loadGoogle, type GoogleInfo } from '../../map/googleAdapter';
import { fail, Field, IconButton, toast } from '../../ui/kit';
import { DurationField, TimeField } from '../../ui/fields';
import { Icon } from '../../ui/Icon';
import { addPhoto, addStop, dayTitle, deleteWithUndo, stopTypeFor, type TripData } from '../data';
import { pickFile } from '../trips/Home';
import { Nearby } from './Nearby';
import type { Draft } from './AddPlace';

const TRUST: Record<Trust, string> = { verified: 'Con fuente', estimated: 'Estimado', personal: 'Anotación propia' };
const LABEL: Record<Suggestion['field'], string> = { openingHours: 'Horarios', price: 'Entrada', website: 'Web', address: 'Dirección', description: 'Descripción' };

export function PlaceCard({ place: p, data, days, onDraft, onShow }: { place: Place; data: TripData; days: Day[]; onDraft: (d: Draft) => void; onShow?: () => void }) {
  const save = (x: Partial<Place>) => void patch('place', p.id, x);
  /** Editar a mano deja el dato como propio hasta que se indique otra cosa. */
  const saveField = (f: PlaceField, x: Partial<Place>) => save({ ...x, sources: { ...p.sources, [f]: { trust: 'personal' } } });
  const [sug, setSug] = useState<Suggestion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const cat = data.categories.get(p.categoryIds[0]);
  const photos = data.photos.filter((x) => x.placeId === p.id);
  const trust = (f: PlaceField) => {
    const s = p.sources[f];
    if (!s) return null;
    const url = s.source && safeUrl(s.source);
    return (
      <span className="trust">
        <select aria-label="Tipo de dato" className={`trust-${s.trust}`} value={s.trust} onChange={(e) => save({ sources: { ...p.sources, [f]: { ...s, trust: e.target.value as Trust } } })}>
          {Object.entries(TRUST).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {url && <a href={url} target="_blank" rel="noreferrer">Ver fuente</a>}
      </span>
    );
  };
  const lookup = async () => {
    setBusy(true);
    try { const s = await osmDetails(p); setSug(s); if (!s.length) toast('OpenStreetMap no tiene más datos de este lugar.'); } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const mine = days.flatMap((d, i) => data.stops.get(d.id)!.filter((x) => x.placeId === p.id).map((x) => ({ s: x, title: dayTitle(d, i) })));
  const saveDuration = (m: number | null) => {
    save({ visitMinutes: m, sources: { ...p.sources, visitMinutes: { trust: 'estimated' } } });
    // Las actividades que usaban la duración del lugar la siguen; las ajustadas aparte se respetan.
    for (const { s: x } of mine) if (mine.length === 1 || x.minutes === null || x.minutes === p.visitMinutes) void patch('stop', x.id, { minutes: m });
  };
  const inDays = days.flatMap((d, i) => (data.stops.get(d.id)!.some((s) => s.placeId === p.id) ? [dayTitle(d, i)] : []));
  const site = p.website && safeUrl(p.website);
  return (
    <div className="card-body">
      <div className="place-head" style={{ '--c': cat?.color ?? '#76706a' } as never}>
        <span className="place-icon"><Icon name={cat?.icon ?? 'pin'} size={20} /></span>
        <Field label="Nombre" hideLabel value={p.name} onSave={(name) => name.trim() && saveField('name', { name: name.trim() })} />
      </div>
      <Field label="Descripción" multiline value={p.description} placeholder="Sin datos" onSave={(v) => saveField('description', { description: v })} hint={trust('description')} />
      <div className="row">
        <a className="btn" href={placeLink(p)} target="_blank" rel="noreferrer"><Icon name="external" /> Google Maps</a>
        {onShow && <button type="button" className="btn" onClick={onShow}><Icon name="map" /> Ver en el mapa</button>}
        <button type="button" className={`btn ${p.visitedAt ? 'on' : ''}`} aria-pressed={!!p.visitedAt} onClick={() => save({ visitedAt: p.visitedAt ? undefined : Date.now() })}><Icon name="check" /> {p.visitedAt ? 'Visitado' : 'Marcar visitado'}</button>
      </div>
      <div className="field"><label htmlFor="add-day">En el itinerario</label>
        {!!inDays.length && <div className="hint">{inDays.join(', ')}</div>}
        <select id="add-day" value="" onChange={(e) => { void addStop(data, e.target.value, { placeId: p.id, type: stopTypeFor(p) }).then(() => toast('Agregado al día.')); }}>
          <option value="">{inDays.length ? 'Agregar a otro día…' : 'Agregar a un día…'}</option>{days.map((d, i) => <option key={d.id} value={d.id}>{dayTitle(d, i)}</option>)}
        </select></div>


      <div className="cols">
        {mine.length ? <div className="stack tight">{mine.map(({ s: x, title }) => <TimeField key={x.id} label={mine.length > 1 ? `Hora de inicio, ${title}` : 'Hora de inicio'} value={x.time} onSave={(time) => void patch('stop', x.id, { time })} hint={!x.time && 'Se calcula según lo anterior'} />)}</div>
          : <div className="field"><span className="label">Hora de inicio</span><p className="hint">Agrega el lugar a un día para ponerle hora.</p></div>}
        <DurationField label="Duración" value={p.visitMinutes ?? mine[0]?.s.minutes ?? null} onSave={saveDuration} hint={trust('visitMinutes')} />
      </div>
      <Field label="Comentarios" multiline value={p.notes} onSave={(notes) => save({ notes })} />

      <GoogleBlock place={p} />
      {p.osmId && <button type="button" className="btn" disabled={busy} onClick={() => void lookup()}><Icon name="search" /> {busy ? 'Buscando…' : 'Buscar horarios y descripción en fuentes abiertas'}</button>}
      {!!sug?.length && (
        <div className="suggest"><strong>Datos encontrados</strong>
          {sug.map((s) => (
            <div key={s.field} className="suggest-row"><div><small>{LABEL[s.field]} · {new URL(s.source).hostname}</small><p>{s.value}</p></div>
              <button type="button" className="btn" onClick={() => { save({ [s.field]: s.value, sources: { ...p.sources, [s.field]: { trust: 'verified', source: s.source } } }); setSug(sug.filter((x) => x !== s)); }}>{p[s.field] ? 'Reemplazar' : 'Usar'}</button></div>))}
        </div>
      )}

      <Field label="Horarios" value={p.openingHours} placeholder="Sin datos. Ej.: Tu-Su 09:00-18:00" onSave={(v) => saveField('openingHours', { openingHours: v })}
        hint={<>{trust('openingHours')} {!p.sources.openingHours && 'Con el formato Mo-Fr 09:00-18:00 (días en inglés) la aplicación avisa si estaría cerrado.'}</>} />
      <Field label="Entrada" value={p.price} placeholder="Sin datos" onSave={(v) => saveField('price', { price: v })} hint={trust('price')} />
      <Field label="Página web" type="url" value={p.website} placeholder="Sin datos" onSave={(v) => saveField('website', { website: v })} hint={<>{site && <a href={site} target="_blank" rel="noreferrer">Abrir página</a>} {trust('website')}</>} />

      <Photos place={p} photos={photos} />
      <details className="section"><summary>Ubicación</summary>
        <Field label="Dirección" value={p.address} placeholder="Sin datos" onSave={(v) => saveField('address', { address: v })} hint={trust('address')} />
        <div className="cols"><Field label="Ciudad" value={p.city} onSave={(city) => save({ city })} /><Field label="País" value={p.country} onSave={(country) => save({ country })} /></div>
        <Field label="Coordenadas (latitud, longitud)" value={`${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`} hint={trust('coords')} onSave={(v) => {
          const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
          if (m && Math.abs(+m[1]) <= 90 && Math.abs(+m[2]) <= 180) saveField('coords', { lat: +m[1], lng: +m[2] });
          else fail(new Error('Escribe las coordenadas así: -23.586381, -65.402436'));
        }} />
      </details>
      <details className="section"><summary>Cerca de aquí</summary><Nearby point={p} onPick={onDraft} /></details>
      <details className="section"><summary>Categorías: {p.categoryIds.map((id) => data.categories.get(id)?.name).filter(Boolean).join(', ') || 'ninguna'}</summary>
        <div className="checks">{[...data.categories.values()].map((c) => (
          <label key={c.id}><input type="checkbox" checked={p.categoryIds.includes(c.id)} onChange={(e) => save({ categoryIds: e.target.checked ? [...p.categoryIds, c.id] : p.categoryIds.filter((x) => x !== c.id) })} /><i style={{ background: c.color }} />{c.name}</label>))}</div>
        <p className="hint">La primera categoría define el color y el icono en el mapa.</p>
      </details>
      <button type="button" className="btn danger" onClick={() => void deleteWithUndo(p.tripId, p.id, `Se eliminó «${p.name}» del viaje y de sus días.`)}><Icon name="trash" /> Eliminar lugar</button>
    </div>
  );
}

const imageOf = (d: DataTransfer | null) => [...(d?.files ?? [])].find((f) => f.type.startsWith('image/'));
const ideaCache = new Map<string, PhotoIdea[]>();
function Photos({ place: p, photos }: { place: Place; photos: Photo[] }) {
  const [ideas, setIdeas] = useState<PhotoIdea[] | null>(() => ideaCache.get(p.id) ?? null);
  const [state, setState] = useState<'idle' | 'busy' | string>('idle');
  const add = (b: Blob, name?: string) => addPhoto(p.tripId, p.id, b, name).then(() => toast('Foto agregada.')).catch(fail);
  useEffect(() => {
    // Pegar texto en un campo sigue funcionando igual: solo se intercepta si hay una imagen.
    const paste = (e: ClipboardEvent) => { const f = imageOf(e.clipboardData); if (f) { e.preventDefault(); void add(f, 'Imagen pegada'); } };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [p.id]);
  const suggest = async () => {
    setState('busy');
    try { const list = await photoIdeas(p); ideaCache.set(p.id, list); setIdeas(list); setState('idle'); } catch (e) { setState((e as Error).message); }
  };
  useEffect(() => { if (!photos.length && !ideas && navigator.onLine) void suggest(); }, []);
  const use = async (x: PhotoIdea) => {
    try {
      const r = await fetch(x.full);
      if (!r.ok) throw new Error('No se pudo descargar la foto.');
      await addPhoto(p.tripId, p.id, await r.blob(), x.title, { caption: x.credit, source: x.page });
      toast('Foto agregada con su autor y licencia.');
    } catch (e) { fail(e); }
  };
  const paste = async () => {
    try {
      for (const i of await navigator.clipboard.read()) { const t = i.types.find((y) => y.startsWith('image/')); if (t) return void add(await i.getType(t), 'Imagen pegada'); }
      fail(new Error('No hay ninguna imagen copiada.'));
    } catch { fail(new Error('El navegador no permitió leer el portapapeles. Prueba con Ctrl+V o Cmd+V.')); }
  };
  const used = new Set(photos.map((x) => x.source));
  const left = ideas?.filter((x) => !used.has(x.page)) ?? [];
  return (
    <div className="field" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { const f = imageOf(e.dataTransfer); if (f) { e.preventDefault(); void add(f, f.name); } }}>
      <span className="label">Fotos</span>
      {!!photos.length && <div className="photos">{photos.map((x) => <PhotoView key={x.id} photo={x} />)}</div>}
      <div className="row">
        <button type="button" className="btn" onClick={async () => { const f = await pickFile('image/*'); if (f) void add(f, f.name); }}><Icon name="camera" /> Agregar</button>
        <button type="button" className="btn" onClick={() => void paste()}><Icon name="copy" /> Pegar imagen</button>
        {!ideas && state !== 'busy' && <button type="button" className="btn" onClick={() => void suggest()}><Icon name="search" /> Sugerir fotos</button>}
      </div>
      {state === 'busy' && <p className="hint">Buscando fotos…</p>}
      {state !== 'busy' && state !== 'idle' && <p className="error-text">{state}</p>}
      {!!left.length && <><span className="hint">Sugerencias de Wikimedia, con licencia para guardarlas. Toca una para agregarla.</span>
        <div className="photos ideas">{left.map((x) => <button type="button" key={x.title} title={`${x.title}. ${x.credit}`} aria-label={`Agregar foto ${x.title}`} onClick={() => void use(x)}><img src={x.thumb} alt="" loading="lazy" /></button>)}</div></>}
      {ideas && !left.length && !photos.length && <p className="hint">No hay sugerencias para este lugar.</p>}
      <a className="hint" href={`https://www.google.com/search?${new URLSearchParams({ tbm: 'isch', q: [p.name, p.city].join(' ') })}`} target="_blank" rel="noreferrer">Buscar en Google Imágenes para copiar y pegar</a>
    </div>
  );
}
function PhotoView({ photo }: { photo: Photo }) {
  const row = useLiveQuery(() => db.blobs.get(photo.id), [photo.id]);
  const [url, setUrl] = useState('');
  useEffect(() => { if (!row) return; const u = URL.createObjectURL(row.blob); setUrl(u); return () => URL.revokeObjectURL(u); }, [row]);
  return (
    <figure>{url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={photo.name} /></a> : <span className="muted">Se descargará al sincronizar</span>}
      {photo.caption && <figcaption>{photo.source && safeUrl(photo.source) ? <a href={safeUrl(photo.source)!} target="_blank" rel="noreferrer">{photo.caption}</a> : photo.caption}</figcaption>}
      <IconButton icon="close" label={`Quitar foto ${photo.name}`} onClick={async () => { const ids = await remove([photo.id]); toast('Foto eliminada.', { undo: () => void restore(ids) }); }} /></figure>
  );
}

/** Datos en vivo de Google: se muestran solo con su mapa activo y no se guardan. */
function GoogleBlock({ place: p }: { place: Place }) {
  const prefs = useMapPrefs();
  const on = usingGoogle(prefs);
  const [info, setInfo] = useState<GoogleInfo | null>(null);
  const [options, setOptions] = useState<{ id: string; name: string; address: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (!on) return null;
  const run = async (job: () => Promise<void>) => { setBusy(true); try { await loadGoogle(prefs.googleKey); await job(); } catch { fail(new Error('Google no devolvió datos. Revisa que «Places API (New)» esté activada para tu clave.')); } finally { setBusy(false); } };
  const show = (id: string) => run(async () => setInfo(await googleInfo(id)));
  return (
    <div className="google"><div className="row"><strong translate="no">Google Maps</strong><span className="spacer" />
      {p.googlePlaceId ? <>
        {!info && <button type="button" className="btn" disabled={busy} onClick={() => void show(p.googlePlaceId!)}>Ver valoración y fotos</button>}
        <button type="button" className="btn" onClick={() => { setInfo(null); void patch('place', p.id, { googlePlaceId: undefined }); }}>Desvincular</button></>
        : <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => setOptions(await googleSearch([p.name, p.city, p.country].join(' '), p)))}><Icon name="link" /> Vincular ficha</button>}</div>
      {options && !p.googlePlaceId && <ul className="list">{options.length ? options.map((o) => <li key={o.id}><button type="button" className="list-row" onClick={() => { void patch('place', p.id, { googlePlaceId: o.id }); setOptions(null); void show(o.id); }}><span><strong>{o.name}</strong><small>{o.address}</small></span></button></li>) : <li className="muted">Google no encontró este lugar.</li>}</ul>}
      {info && <div className="stack">
        <p>{info.rating === null ? 'Sin valoración' : <><strong>{info.rating.toLocaleString('es')}</strong> de 5 · {info.reviews?.toLocaleString('es') ?? 0} opiniones</>}{info.openNow !== null && ` · ${info.openNow ? 'Abierto ahora' : 'Cerrado ahora'}`}</p>
        {!!info.photos.length && <div className="photos">{info.photos.map((f) => <figure key={f.src}><img src={f.src} alt={info.name} /><figcaption>{f.href ? <a href={f.href} target="_blank" rel="noreferrer">{f.credit}</a> : f.credit}</figcaption></figure>)}</div>}
        {info.hours.length ? <ul className="plain">{info.hours.map((h) => <li key={h}>{h}</li>)}</ul> : <p className="muted">Google no indica horarios.</p>}
        {info.url && <a href={info.url} target="_blank" rel="noreferrer">Ver opiniones en Google Maps</a>}
      </div>}
    </div>
  );
}
