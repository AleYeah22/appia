import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/wdth.css';
import './ui/styles.css';
import './ui/prefs';
import { App } from './App';
import { startSync } from './sync/controller';

void startSync().catch((e) => console.error(e));
createRoot(document.getElementById('root')!).render(<App />);
