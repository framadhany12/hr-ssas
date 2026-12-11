import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { avatarColors, initials } from '../format.js';
import Icon from './Icon.jsx';

/** Muat data dengan tiga keadaan eksplisit: loading, error, data. */
export function useQuery(fn, deps = []) {
  const [state, set] = useState({ loading: true, error: null, data: null });
  const seq = useRef(0);
  const load = useCallback(() => {
    const id = ++seq.current;
    set((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => id === seq.current && set({ loading: false, error: null, data }),
      (error) => id === seq.current && set({ loading: false, error, data: null }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

export const Avatar = ({ name, size }) => {
  const [bg, fg] = avatarColors(name);
  return <span className={`avatar ${size === 'lg' ? 'lg' : ''}`} style={{ background: bg, color: fg }} aria-hidden="true">{initials(name)}</span>;
};

export const Badge = ({ tone = '', children }) => <span className={`badge ${tone}`}>{children}</span>;
export const StatusBadge = ({ map, value }) => {
  const [label, tone] = map[value] || [value, 'mute'];
  return <Badge tone={tone}>{label}</Badge>;
};

export function Button({ variant, size, icon, children, className = '', ...rest }) {
  return (
    <button type="button" className={`btn ${variant || ''} ${size || ''} ${className}`} {...rest}>
      {icon && <Icon name={icon} size={18} />}
      {children}
    </button>
  );
}

export function Card({ title, sub, action, children, className = '' }) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="card-head">
          <div><h2>{title}</h2>{sub && <p className="sub">{sub}</p>}</div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Field({ label, error, hint, children }) {
  const id = useId();
  const child = children({ id, 'aria-invalid': error ? 'true' : undefined, 'aria-describedby': error ? `${id}-e` : hint ? `${id}-h` : undefined });
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {child}
      {hint && !error && <span className="hint" id={`${id}-h`}>{hint}</span>}
      {error && <span className="err" id={`${id}-e`} role="alert">{error}</span>}
    </div>
  );
}

export const Loading = ({ rows = 4, label = 'Memuat data' }) => (
  <div role="status" aria-live="polite" style={{ display: 'grid', gap: 12, padding: '6px 0' }}>
    <span className="sr-only">{label}</span>
    {Array.from({ length: rows }, (_, i) => <div key={i} className="loading-line" style={{ width: `${95 - i * 9}%` }} />)}
  </div>
);

export const ErrorState = ({ error, onRetry }) => (
  <div className="state error" role="alert">
    <strong>Data belum bisa dimuat</strong>
    <p>{error?.message || 'Terjadi kesalahan.'}</p>
    {onRetry && <Button size="sm" onClick={onRetry}>Muat ulang</Button>}
  </div>
);

export const EmptyState = ({ title, children, action }) => (
  <div className="state">
    <strong>{title}</strong>
    {children && <p>{children}</p>}
    {action}
  </div>
);

/** Tampilkan loading/error/kosong/isi untuk satu hasil useQuery. */
export function Async({ q, empty, children, rows }) {
  if (q.loading && !q.data) return <Loading rows={rows} />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (empty && empty(q.data)) return empty.render ? empty.render() : null;
  return children(q.data);
}

export function Pager({ page, limit, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  return (
    <div className="pager">
      <span>{total === 0 ? '0 data' : `${(page - 1) * limit + 1}-${Math.min(page * limit, total)} dari ${total}`}</span>
      <div className="toolbar">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>Sebelumnya</Button>
        <span aria-live="polite">Hal. {page} / {pages}</span>
        <Button size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>Berikutnya</Button>
      </div>
    </div>
  );
}

/** Dialog modal: fokus masuk ke dialog, Escape menutup, fokus kembali ke pemicu. */
export function Dialog({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement;
    const el = ref.current;
    el.querySelector('input, select, textarea, button:not([data-close])')?.focus();
    const key = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const f = [...el.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')];
        if (!f.length) return;
        const first = f[0]; const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('keydown', key); prev?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn icon sm" data-close onClick={onClose} aria-label="Tutup dialog"><Icon name="close" size={18} /></button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function useToast() {
  const [toast, setToast] = useState(null);
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  const node = toast ? <div className={`toast ${toast.bad ? 'bad' : ''}`} role={toast.bad ? 'alert' : 'status'}>{toast.text}</div> : null;
  return [(text, bad = false) => setToast({ text, bad }), node];
}

export function Tabs({ tabs, value, onChange, label }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([id, text]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => onChange(id)}>{text}</button>
      ))}
    </div>
  );
}
