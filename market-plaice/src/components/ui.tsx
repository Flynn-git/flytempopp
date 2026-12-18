import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { copyText } from '../lib/format';
import { useApp } from '../state';

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    ref.current?.querySelector<HTMLElement>('input,textarea,select,button')?.focus();
    return () => removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Score({ value, title }: { value: number; title?: string }) {
  const tone = value >= 70 ? 'hi' : value >= 50 ? 'mid' : 'lo';
  return (
    <span className={`score ${tone}`} title={title} aria-label={`Score ${value} of 100`}>
      <i style={{ '--w': `${value}%` } as CSSProperties} />
      <b>{value}</b>
    </span>
  );
}

export function Pill({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={`pill ${tone ?? ''}`}>{children}</span>;
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const { toast } = useApp();
  return (
    <button className="secondary" onClick={async () => toast((await copyText(text)) ? 'Copied to clipboard' : 'Copy failed: select the text and copy it')}>
      {label}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children} ↗
    </a>
  );
}

export function Select<T extends string>({ value, onChange, options, label, all }: { value: T | ''; onChange: (v: T | '') => void; options: readonly T[]; label: string; all?: string }) {
  return (
    <label className="sel">
      <span className="sr">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T | '')} aria-label={label}>
        {all !== undefined && <option value="">{all}</option>}
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </label>
  );
}

/** Two-step button for destructive actions (no browser confirm(): it is blocked in sandboxed previews). */
export function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void | Promise<void> }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={`ghost danger${armed ? ' armed' : ''}`} onClick={() => (armed ? void onConfirm() : setArmed(true))}>
      {armed ? confirm : label}
    </button>
  );
}
