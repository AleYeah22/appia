import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, put } from '../../db/db';
import type { Entity } from '../../domain/types';
import { ago, isoDate } from '../../domain/format';
import { download, exportJson } from '../../export/exports';
import { setMapPrefs, useMapPrefs } from '../../map/settings';
import { fail, IconButton, toast } from '../../ui/kit';
import { chooseHour12, useHour12 } from '../../ui/prefs';
import { Icon } from '../../ui/Icon';
import { SyncPanel } from '../SyncBadge';
import { importFlow } from '../trips/Home';

const KIND: Record<Entity['kind'], string> = { folder: 'Carpeta', category: 'Categoría', trip: 'Viaje', place: 'Lugar', itinerary: 'Itinerario', day: 'Día', stop: 'Actividad', leg: 'Traslado', expense: 'Gasto', photo: 'Foto', link: 'Viaje compartido' };
const title = (e: Entity) => ('name' in e && e.name) || ('title' in e && e.title) || ('concept' in e && e.concept) || KIND[e.kind];
const IGNORE = new Set(['id', 'kind', 'updatedAt', 'by', 'order', 'tripId', 'sources']);
const diff = (a: Entity, b: Entity) => {
  const x = a as unknown as Record<string, unknown>, y = b as unknown as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !IGNORE.has(k) && !k.endsWith('Id') && !k.endsWith('Ids') && JSON.stringify(x[k]) !== JSON.stringify(y[k]));
  const show = (v: unknown) => (v === undefined || v === '' || v === null ? '(vacío)' : String(v).slice(0, 160));
  return keys.map((k) => (k === 'deletedAt' ? (x[k] ? 'Un dispositivo lo eliminó y otro lo editó.' : 'Un dispositivo lo editó y otro lo eliminó.') : `${show(x[k])} → quedó ${show(y[k])}`));
};

export function Settings() {
  const prefs = useMapPrefs();
  const h12 = useHour12();
  const [key, setKey] = useState(prefs.googleKey);
  const conflicts = useLiveQuery(() => db.conflicts.orderBy('at').reverse().toArray(), []) ?? [];
  const origin = location.origin;
  // Publicada en GitHub Pages, la dirección indica el repositorio: ahí se atienden las consultas.
  const repo = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1], name = location.pathname.split('/')[1];
  return (
    <div className="home">
      <header className="topbar"><IconButton icon="chevLeft" label="Volver" onClick={() => (history.length > 1 ? history.back() : (location.hash = '/'))} /><span className="brand">Ajustes</span></header>
      <main className="settings">
        <section><h2>Google Drive</h2><SyncPanel /></section>
        {!!conflicts.length && <section><h2>Conflictos</h2><p className="muted">Se editó lo mismo en dos dispositivos. Quedó la versión más reciente; aquí puedes recuperar la otra.</p>
          <ul className="list">{conflicts.map((c) => <li key={c.id} className="conflict"><strong>{KIND[c.lost.kind]}: {title(c.lost)}</strong> <small>{ago(c.at)}</small>
            <ul className="plain">{diff(c.lost, c.kept).map((t, i) => <li key={i}>{t}</li>)}</ul>
            <div className="row"><button type="button" className="btn" onClick={async () => { await put([c.lost]); await db.conflicts.delete(c.id); toast('Se recuperó la otra versión.'); }}>Recuperar la otra versión</button><button type="button" className="btn" onClick={() => void db.conflicts.delete(c.id)}>Está bien así</button></div></li>)}</ul></section>}
        <section><h2>Formato de hora</h2><div className="choice">
          <label><input type="radio" name="hour" checked={!h12} onChange={() => chooseHour12(false)} /> <span><strong>24 horas</strong><small>21:30</small></span></label>
          <label><input type="radio" name="hour" checked={h12} onChange={() => chooseHour12(true)} /> <span><strong>AM y PM</strong><small>9:30 PM</small></span></label></div></section>
        <section><h2>Mapa</h2>
          <div className="choice"><label><input type="radio" name="prov" checked={prefs.provider === 'open'} onChange={() => setMapPrefs({ provider: 'open' })} /> <span><strong>Mapa abierto</strong><small>OpenStreetMap. Sin clave ni costo.</small></span></label>
            <label><input type="radio" name="prov" disabled={!prefs.googleKey} checked={prefs.provider === 'google'} onChange={() => setMapPrefs({ provider: 'google' })} /> <span><strong>Google Maps</strong><small>Con valoraciones, horarios y fotos de Google. Requiere tu propia clave.</small></span></label></div>
          <form className="row" onSubmit={(e) => { e.preventDefault(); const k = key.trim(); setMapPrefs({ googleKey: k, provider: k ? 'google' : 'open' }); toast(k ? 'Clave guardada en este dispositivo.' : 'Clave eliminada.'); }}>
            <div className="field grow"><label htmlFor="gk">Clave de Google Maps</label><input id="gk" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="AIza…" /></div><button className="btn">Guardar</button></form>
          <details className="section"><summary>Cómo obtener la clave y evitar cobros</summary><ol>
            <li>En <a href="https://console.cloud.google.com/google/maps-apis" target="_blank" rel="noreferrer">Google Cloud</a>, crea un proyecto y activa la facturación. Google da una cuota mensual gratuita y cobra lo que la supere.</li>
            <li>Activa «Maps JavaScript API» y «Places API (New)».</li>
            <li>Crea una clave y restríngela a esas dos API y al sitio <code>{origin}/*</code>.</li>
            <li>En «Cuotas», pon un máximo diario bajo a cada API. Es lo que realmente impide un cobro inesperado: las alertas de presupuesto solo avisan.</li></ol>
            <p>La clave queda solo en este dispositivo. No se copia a Drive ni a las exportaciones. Las rutas y la búsqueda siguen usando fuentes abiertas, que sí permiten guardar los resultados.</p></details>
        </section>
        <section><h2>Copia de seguridad</h2><div className="row">
          <button type="button" className="btn" onClick={() => exportJson().then((j) => download(`appia-${isoDate()}.appia.json`, j, 'application/json')).catch(fail)}><Icon name="download" /> Exportar todo</button>
          <button type="button" className="btn" onClick={() => void importFlow()}><Icon name="upload" /> Importar</button></div>
          <p className="muted">Importar nunca sobrescribe: si el viaje ya existe, entra como copia.</p></section>
        <section><h2>Fuentes y privacidad</h2><ul className="plain">
          <li>Mapa: <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>, © OpenMapTiles, © colaboradores de <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>. <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noreferrer">Corregir el mapa</a></li>
          <li>Búsqueda: <a href="https://photon.komoot.io" target="_blank" rel="noreferrer">Photon</a>. Rutas: <a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noreferrer">OSRM de FOSSGIS</a>. Lugares cercanos: Overpass.</li>
          <li>Transporte público: <a href="https://transitous.org/" target="_blank" rel="noreferrer">Transitous</a>, un servicio comunitario. <a href="https://transitous.org/sources/" target="_blank" rel="noreferrer">Fuentes de los horarios</a>. No cubre todas las ciudades.</li>
          <li>Descripciones: Wikipedia, CC BY-SA 4.0. Fotos sugeridas: Wikimedia Commons, cada una con su autor y licencia.</li>
          <li>Lo que buscas y las coordenadas de tus rutas se envían a esos servicios para obtener respuesta. Tus viajes solo están en tus dispositivos y en tu Drive.</li>
          <li><a href="privacidad.html">Política de Privacidad</a></li>
          {repo && name && <li>Contacto: <a href={`https://github.com/${repo}/${name}/issues`} target="_blank" rel="noreferrer">página del proyecto en GitHub</a>.</li>}</ul></section>
      </main>
    </div>
  );
}
