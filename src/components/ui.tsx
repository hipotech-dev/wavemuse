import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronLeft, Heart, X } from 'lucide-react';
import type { EntityType } from '../types';
import { useLibrary } from '../stores/library';
import { favKey, toggleFavourite } from '../services/storage/repository';
import { attempt } from '../stores/ui';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export function IconButton({ label, className = '', children, ...rest }: ButtonProps & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} className={`icon-btn ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Button({ variant = 'soft', className = '', ...rest }: ButtonProps & { variant?: 'primary' | 'soft' | 'danger' }) {
  return <button type="button" className={`btn btn-${variant} ${className}`} {...rest} />;
}

export function FavButton({ type, id, name }: { type: EntityType; id: string; name: string }) {
  const on = useLibrary((s) => s.favourites.has(favKey(type, id)));
  return (
    <IconButton
      label={on ? `Remove ${name} from favourites` : `Add ${name} to favourites`}
      aria-pressed={on}
      className={on ? 'text-accent' : 'text-muted'}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); void attempt(() => toggleFavourite(type, id)); }}
    >
      <Heart key={String(on)} className={`h-5 w-5 ${on ? 'pop fill-current' : ''}`} />
    </IconButton>
  );
}

export function PageHeader({ title, back, actions, children }: {
  title: string; back?: boolean; actions?: ReactNode; children?: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <header className="page-header">
      <div className="flex min-h-12 items-center gap-2">
        {back && <IconButton label="Back" onClick={() => navigate(-1)} className="-ml-3"><ChevronLeft /></IconButton>}
        <h1 className="min-w-0 flex-1 truncate text-[1.75rem] font-bold tracking-tight">{title}</h1>
        {actions}
      </div>
      {children}
    </header>
  );
}

export function EmptyState({ icon, title, text, children }: { icon?: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-14 text-center">
      <div className="empty-art" aria-hidden="true">{icon ?? <WaveBars />}</div>
      <h2 className="mt-5 text-lg font-semibold">{title}</h2>
      <p className="mt-1.5 text-sm text-muted">{text}</p>
      {children && <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>}
    </div>
  );
}

export function WaveBars({ playing = false }: { playing?: boolean }) {
  return (
    <span className={`bars ${playing ? 'bars-live' : ''}`} aria-hidden="true">
      {[0.4, 0.75, 1, 0.6, 0.85].map((h, i) => <i key={i} style={{ height: `${h * 100}%`, animationDelay: `${i * -0.21}s` }} />)}
    </span>
  );
}

export const Skeleton = () => (
  <div className="space-y-3 py-6" role="status" aria-label="Loading your library">
    {[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-14" />)}
  </div>
);

export function Section({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {to && <Link to={to} className="-my-3 px-1 py-3 text-sm font-medium text-accent">See all</Link>}
      </div>
      {children}
    </section>
  );
}

export function Card({ to, onClick, art, title, subtitle }: {
  to?: string; onClick?: () => void; art: ReactNode; title: string; subtitle?: string;
}) {
  const body = (
    <>
      {art}
      <span className="mt-2 block truncate text-sm font-medium">{title}</span>
      {subtitle && <span className="block truncate text-xs text-muted">{subtitle}</span>}
    </>
  );
  return to
    ? <Link to={to} className="card">{body}</Link>
    : <button type="button" onClick={onClick} className="card">{body}</button>;
}

export function Chips<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div className="shelf-scroll -mx-4 flex gap-2 overflow-x-auto px-4 py-1" role="group" aria-label={label}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={id === value} className="chip" onClick={() => onChange(id)}>{text}</button>
      ))}
    </div>
  );
}

/** Native modal dialog: focus trapping, Escape and inert background come from the browser. */
export function Sheet({ title, onClose, children, className = '' }: {
  title: string; onClose: () => void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={`sheet ${className}`}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="sheet-body">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X /></IconButton>
        </div>
        {children}
      </div>
    </dialog>
  );
}
