import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Icon } from './Icon';

/* ---------- Campos con guardado automático ---------- */
interface FieldProps {
  label: string; value: string; onSave: (v: string) => void; type?: 'text' | 'date' | 'time' | 'number' | 'url'; multiline?: boolean;
  placeholder?: string; hint?: ReactNode; hideLabel?: boolean; min?: number;
}
export function Field({ label, value, onSave, type = 'text', multiline, placeholder, hint, hideLabel, min }: FieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef({ draft, value, onSave });
  latest.current = { draft, value, onSave };
  const flush = () => {
    clearTimeout(timer.current);
    const { draft: d, value: v, onSave: save } = latest.current;
    if (d !== null && d !== v) save(d);
  };
  // Si se cierra el panel a mitad de una edición, el texto se guarda igual.
  useEffect(() => {
    addEventListener('pagehide', flush);
    return () => { removeEventListener('pagehide', flush); flush(); };
  }, []);
  const props = {
    id, placeholder, value: draft ?? value,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value); latest.current.draft = e.target.value;
      clearTimeout(timer.current); timer.current = setTimeout(flush, 700);
    },
    onBlur: () => { flush(); setDraft(null); },
  };
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'sr' : ''}>{label}</label>
      {multiline ? <textarea rows={3} {...props} /> : <input type={type} min={min} {...props} />}
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
export function Select({ label, value, onChange, children, hideLabel }: { label: string; value: string; onChange: (v: string) => void; children: ReactNode; hideLabel?: boolean }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id} className={hideLabel ? 'sr' : ''}>{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>{children}</select>
    </div>
  );
}
export function IconButton({ icon, label, onClick, active, danger, disabled }: { icon: string; label: string; onClick: () => void; active?: boolean; danger?: boolean; disabled?: boolean }) {
  return (
    <button type="button" className={`icon-btn ${active ? 'active' : ''} ${danger ? 'danger' : ''}`} aria-label={label} title={label} aria-pressed={active} onClick={onClick} disabled={disabled}>
      <Icon name={icon} />
    </button>
  );
}
export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return <div className="empty"><Icon name={icon} size={28} /><strong>{title}</strong>{children && <div>{children}</div>}</div>;
}
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current?.open) ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="modal-body">
        <header><h2>{title}</h2><IconButton icon="close" label="Cerrar" onClick={onClose} /></header>
        {children}
      </div>
    </dialog>
  );
}

/* ---------- Avisos y confirmaciones globales ---------- */
interface Toast { id: number; text: string; undo?: () => void; error?: boolean; sticky?: { label: string; run: () => void } }
interface Ask { title: string; text: string; yes: string; resolve: (v: boolean) => void }
let ui: { toasts: Toast[]; ask: Ask | null } = { toasts: [], ask: null };
let n = 0;
const subs = new Set<() => void>();
const set = (x: Partial<typeof ui>) => { ui = { ...ui, ...x }; subs.forEach((f) => f()); };
const drop = (id: number) => set({ toasts: ui.toasts.filter((t) => t.id !== id) });
export function toast(text: string, opts: Omit<Toast, 'id' | 'text'> = {}) {
  const id = ++n;
  set({ toasts: [...ui.toasts.slice(-2), { id, text, ...opts }] });
  if (!opts.sticky) setTimeout(() => drop(id), opts.undo || opts.error ? 8000 : 3500);
}
export const fail = (e: unknown) => toast(e instanceof Error ? e.message : 'Algo salió mal.', { error: true });
export const ask = (title: string, text: string, yes: string) => new Promise<boolean>((resolve) => set({ ask: { title, text, yes, resolve } }));

export function Overlays() {
  const s = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => ui);
  const answer = (v: boolean) => { s.ask?.resolve(v); set({ ask: null }); };
  return (
    <>
      <div className="toasts" role="status">
        {s.toasts.map((t) => (
          <div key={t.id} className={`toast ${t.error ? 'error' : ''}`}>
            <span>{t.text}</span>
            {t.undo && <button type="button" onClick={() => { t.undo!(); drop(t.id); }}><Icon name="undo" size={16} /> Deshacer</button>}
            {t.sticky && <button type="button" onClick={t.sticky.run}>{t.sticky.label}</button>}
            {t.sticky && <button type="button" aria-label="Cerrar aviso" onClick={() => drop(t.id)}><Icon name="close" size={16} /></button>}
          </div>
        ))}
      </div>
      {s.ask && (
        <Modal title={s.ask.title} onClose={() => answer(false)}>
          <p>{s.ask.text}</p>
          <footer><button type="button" className="btn" onClick={() => answer(false)}>Cancelar</button><button type="button" className="btn primary" onClick={() => answer(true)}>{s.ask.yes}</button></footer>
        </Modal>
      )}
    </>
  );
}
