import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Overlays, toast } from './ui/kit';
import { useRoute } from './ui/router';
import { Home } from './features/trips/Home';
import { download, exportJson } from './export/exports';

const Planner = lazy(() => import('./features/planner/Planner').then((m) => ({ default: m.Planner })));
const Travel = lazy(() => import('./features/travel/Travel').then((m) => ({ default: m.Travel })));
const Join = lazy(() => import('./features/Share').then((m) => ({ default: m.Join })));
const Settings = lazy(() => import('./features/settings/Settings').then((m) => ({ default: m.Settings })));
const Print = lazy(() => import('./features/Print').then((m) => ({ default: m.Print })));

class Guard extends Component<{ children: ReactNode }, { error?: Error }> {
  state: { error?: Error } = {};
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return <div className="empty"><strong>Algo falló al mostrar esta pantalla</strong><p>Tus datos siguen guardados. Detalle: {this.state.error.message}</p>
      <div className="row"><button type="button" className="btn primary" onClick={() => location.reload()}>Recargar</button><button type="button" className="btn" onClick={() => void exportJson().then((j) => download('appia-respaldo.appia.json', j, 'application/json'))}>Descargar mis datos</button></div></div>;
  }
}
export function App() {
  const [page, a, b, c] = useRoute();
  const { needRefresh: [fresh], updateServiceWorker } = useRegisterSW();
  // No se recarga sola: podría interrumpir una edición.
  useEffect(() => { if (fresh) toast('Hay una versión nueva de Appia.', { sticky: { label: 'Actualizar', run: () => void updateServiceWorker(true) } }); }, [fresh]);
  return (
    <>
      <Guard key={location.hash}><Suspense fallback={null}>
        {page === 'viaje' && a ? <Planner key={a} tripId={a} /> : page === 'en-viaje' && a ? <Travel key={a} tripId={a} /> : page === 'imprimir' && a && b ? <Print tripId={a} itineraryId={b} dayId={c} /> : page === 'unirse' && a && b ? <Join fileId={a} photosId={b} /> : page === 'ajustes' ? <Settings /> : <Home />}
      </Suspense></Guard>
      <Overlays />
    </>
  );
}
