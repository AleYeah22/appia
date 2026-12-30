import { useEffect, useRef, useState } from 'react';
import { guessCategory } from '../../domain/categories';
import type { Point } from '../../domain/geo';
import { reverse, searchPlaces, type Found } from '../../services/open';
import { fail, IconButton, toast } from '../../ui/kit';
import { Icon } from '../../ui/Icon';
import { addPlace, addStop, dayTitle, stopTypeFor, type TripData } from '../data';
import type { Day } from '../../domain/types';

export type Draft = Pick<Found, 'name' | 'lat' | 'lng'> & Partial<Found>;

export function SearchBox({ near, onPick }: { near: () => Point | null; onPick: (f: Found) => void }) {
  const [q, setQ] = useState('');
  const [state, setState] = useState<{ list: Found[]; error?: string; busy?: boolean } | null>(null);
  const skip = useRef(false);
  useEffect(() => {
    if (skip.current) { skip.current = false; return; }
    if (q.trim().length < 3) { setState(null); return; }
    const c = new AbortController();
    const t = setTimeout(async () => {
      setState((s) => ({ list: s?.list ?? [], busy: true }));
      try { setState({ list: await searchPlaces(q.trim(), near(), c.signal) }); } catch (e) { if (!c.signal.aborted) setState({ list: [], error: (e as Error).message }); }
    }, 400);
    return () => { clearTimeout(t); c.abort(); };
  }, [q]);
  const pick = (f: Found) => { skip.current = true; setQ(''); setState(null); onPick(f); };
  return (
    <div className="search">
      <Icon name="search" />
      <input type="search" aria-label="Buscar un lugar" placeholder="Buscar ciudad, museo, restaurante…" value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') setState(null); if (e.key === 'Enter' && state?.list[0] && !state.busy) pick(state.list[0]); }} />
      {state && (
        <ul className="results">
          {state.error ? <li className="error-text pad">{state.error}</li>
            : state.busy && !state.list.length ? <li className="muted pad">Buscando…</li>
              : !state.list.length ? <li className="muted pad">Sin resultados. Prueba otro nombre o marca el punto en el mapa.</li>
                : state.list.map((f, i) => <li key={f.osmId + i}><button type="button" onClick={() => pick(f)}><strong>{f.name}</strong><small>{f.label}</small></button></li>)}
        </ul>
      )}
    </div>
  );
}

export async function draftFromPoint(p: Point): Promise<Draft> {
  // El punto exacto es el elegido; del buscador solo se toma el contexto.
  const f = await reverse(p).catch(() => null);
  return { name: '', ...p, city: f?.city, state: f?.state, country: f?.country, countryCode: f?.countryCode };
}

export function DraftCard({ draft, data, days, onDone, onCancel, defaultDay = '' }: { draft: Draft; data: TripData; days: Day[]; onDone: (placeId: string) => void; onCancel: () => void; defaultDay?: string }) {
  const [name, setName] = useState(draft.name);
  const [cat, setCat] = useState(() => (draft.key ? guessCategory(draft.key, draft.value) : 'cat-otros'));
  const [day, setDay] = useState(defaultDay);
  const cats = [...data.categories.values()];
  const same = draft.osmId ? data.places.find((p) => p.osmId === draft.osmId) : undefined;
  const save = async () => {
    try {
      const place = same ?? (await addPlace(data.trip.id, { ...draft, name: name.trim() }, data.categories.has(cat) ? cat : cats[0]?.id ?? 'cat-otros'));
      if (day) await addStop(data, day, { placeId: place.id, type: stopTypeFor(place) });
      toast(day ? 'Agregado al viaje y al día.' : 'Agregado al viaje.');
      onDone(place.id);
    } catch (e) { fail(e); }
  };
  return (
    <form className="draft" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void save(); }}>
      <header><strong>{same ? 'Ya está en este viaje' : 'Agregar lugar'}</strong><IconButton icon="close" label="Cancelar" onClick={onCancel} /></header>
      <div className="field"><label htmlFor="d-name">Nombre</label><input id="d-name" autoFocus={!draft.name} required disabled={!!same} value={name} onChange={(e) => setName(e.target.value)} />
        {(draft.label || draft.city) && <div className="hint">{draft.label || [draft.city, draft.country].filter(Boolean).join(', ')}</div>}</div>
      {!same && <div className="field"><label htmlFor="d-cat">Categoría</label><select id="d-cat" value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
      <div className="field"><label htmlFor="d-day">Día</label><select id="d-day" value={day} onChange={(e) => setDay(e.target.value)}><option value="">Decidir después</option>{days.map((d, i) => <option key={d.id} value={d.id}>{dayTitle(d, i)}</option>)}</select></div>
      <button className="btn primary" disabled={!!same && !day}><Icon name="plus" /> {same ? 'Agregar al día' : 'Agregar al viaje'}</button>
    </form>
  );
}
