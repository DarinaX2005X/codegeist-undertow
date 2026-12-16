import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { IconCalendar, IconCheck, IconChevronDown, IconClose } from './Icons';

/* ---------------- Button ----------------
   primary: the flare. One per screen, on the action that acts on the leak
   (Build the case, Create page and epic).
   secondary: a sheet with an ink edge. quiet: text that answers on hover.
   pending: keeps its width, names the real stage, blocks repeats. */
export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'quiet';
  icon?: ReactNode;
  pending?: string | false;
  wide?: boolean;
  /** shown under a disabled button: why it cannot be pressed */
  reason?: string;
};

export function Button({ variant = 'secondary', icon, pending, wide, reason, children, className = '', disabled, ...rest }: ButtonProps) {
  const reasonId = useId();
  const btn = (
    <button
      {...rest}
      className={`ut-btn ut-btn--${variant} ${wide ? 'ut-btn--wide' : ''} ${className}`}
      aria-disabled={disabled || !!pending || undefined}
      aria-busy={!!pending || undefined}
      aria-describedby={reason ? reasonId : rest['aria-describedby']}
      onClick={disabled || pending ? (e) => e.preventDefault() : rest.onClick}
    >
      {pending ? <span className="ut-btn__tide" aria-hidden /> : icon}
      <span className="ut-btn__text">{pending || children}</span>
    </button>
  );
  if (!reason) return btn;
  return (
    <span className="ut-btn-wrap">
      {btn}
      <span id={reasonId} className="ut-small ut-btn-reason">
        {reason}
      </span>
    </span>
  );
}

/* ---------------- Text link ---------------- */
export function TextLink({ href, children, external, onClick }: { href?: string; children: ReactNode; external?: boolean; onClick?: () => void }) {
  return (
    <a className="ut-link" href={href || '#'} onClick={(e) => { if (!href) e.preventDefault(); onClick?.(); }} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
      {children}
    </a>
  );
}

/* ---------------- Issue key: a link to the record in Jira ---------------- */
export interface IssueKeyLink {
  href?: string;
  /** opens the issue itself (e.g. the Forge router); the click does not follow href */
  onOpen?: () => void;
  /** the issue is not in Jira (the bundled sample): the key is plain text */
  plain?: boolean;
  /** why a plain key does not open, shown on hover */
  note?: string;
}

export function IssueKey({ k, href, onOpen, plain, note }: { k: string } & IssueKeyLink) {
  if (plain) {
    return (
      <span className="ut-key" data-plain title={note}>
        {k}
      </span>
    );
  }
  return (
    <a
      className="ut-key"
      href={href || `#${k}`}
      onClick={(e) => {
        if (onOpen) { e.preventDefault(); onOpen(); } else if (!href) e.preventDefault();
      }}
    >
      {k}
    </a>
  );
}

/* ---------------- Period picker: a fact chip that opens a menu ---------------- */
export interface PeriodOption {
  id: string;
  label: string;
  range: string;
}

export function PeriodPicker({ options, value, onChange, defaultOpen = false }: { options: PeriodOption[]; value: string; onChange: (id: string) => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.id === value)));
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const current = options.find((o) => o.id === value) || options[0];

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);
  useLayoutEffect(() => {
    if(open && !defaultOpen){
      setActive(Math.max(0, options.findIndex(o=>o.id===value)));
      list.current?.focus({preventScroll:true});
    }
  }, [open, defaultOpen]);

  useLayoutEffect(()=>{
    if(open && !defaultOpen) list.current?.children[active]?.scrollIntoView({block:'nearest'});
  },[active,open,defaultOpen]);

  const choose = (i: number) => {
    onChange(options[i].id);
    setOpen(false);
    (root.current?.querySelector('.ut-chip') as HTMLElement | null)?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Tab') setOpen(false);
    if (e.key === 'Home') {e.preventDefault(); setActive(0);}
    if (e.key === 'End') {e.preventDefault(); setActive(options.length-1);}
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active); }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); (root.current?.querySelector('.ut-chip') as HTMLElement | null)?.focus(); }
  };

  return (
    <div className="ut-picker" ref={root}>
      <button
        className="ut-chip"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        data-open={open || undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } }}
      >
        <IconCalendar size={18} />
        <span className="ut-chip__text">
          <span className="ut-chip__main">{current.label}</span>
          <span className="ut-chip__note">{current.range}</span>
        </span>
        <IconChevronDown size={16} />
      </button>
      {open && (
        <ul className="ut-menu" role="listbox" id={listId} tabIndex={-1} ref={list} onKeyDown={onKey} aria-activedescendant={`${listId}-${active}`} aria-label="Period">
          {options.map((o, i) => (
            <li
              key={o.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={o.id === value}
              data-active={i === active || undefined}
              className="ut-menu__row"
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(i)}
            >
              <span className="ut-menu__mark">{o.id === value && <IconCheck size={16} />}</span>
              <span className="ut-menu__label">{o.label}</span>
              <span className="ut-menu__note">{o.range}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------- Segmented switch: whose data the map shows ---------------- */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  const idx = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div className="ut-seg" role="radiogroup" aria-label={label} style={{ ['--seg-n' as string]: options.length, ['--seg-i' as string]: idx }}>
      <span className="ut-seg__thumb" aria-hidden />
      {options.map((o, i) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={o.id === value}
          tabIndex={o.id === value ? 0 : -1}
          className="ut-seg__opt"
          onClick={() => onChange(o.id)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const n = (i + (e.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
              onChange(options[n].id);
              ((e.currentTarget.parentElement?.children[n + 1] as HTMLElement) || null)?.focus();
            }
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Field ---------------- */
export function Field({
  label, hint, error, prefix, suffix, value, onChange, inputMode = 'decimal', placeholder, id,
}: {
  label: string; hint?: string; error?: string; prefix?: string; suffix?: string; value: string;
  onChange: (v: string) => void; inputMode?: 'decimal' | 'numeric' | 'text'; placeholder?: string; id?: string;
}) {
  const auto = useId();
  const fid = id || auto;
  return (
    <div className="ut-field" data-invalid={!!error || undefined}>
      <label className="ut-label" htmlFor={fid}>{label}</label>
      <div className="ut-field__box">
        {prefix && <span className="ut-field__affix">{prefix}</span>}
        <input
          id={fid}
          className="ut-field__input"
          value={value}
          inputMode={inputMode}
          placeholder={placeholder}
          aria-invalid={!!error || undefined}
          aria-describedby={`${fid}-msg`}
          onChange={(e) => onChange(e.target.value)}
        />
        {suffix && <span className="ut-field__affix">{suffix}</span>}
      </div>
      <p id={`${fid}-msg`} className={error ? 'ut-field__error' : 'ut-small'}>{error || hint}</p>
    </div>
  );
}

/* ---------------- Notice: a note laid on the chart, in the flow ---------------- */
export function Notice({ tone = 'info', icon, title, children, action }: { tone?: 'info' | 'problem'; icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={`ut-notice ut-notice--${tone}`} role={tone === 'problem' ? 'alert' : 'status'}>
      <span className="ut-notice__icon">{icon}</span>
      <div className="ut-notice__body">
        <p className="ut-label">{title}</p>
        {children && <div className="ut-small ut-notice__text">{children}</div>}
      </div>
      {action && <div className="ut-notice__action">{action}</div>}
    </div>
  );
}

/* ---------------- Choice list: options that commit only on the dialog's button ---------------- */
export function ChoiceList<T extends string>({ options, value, onChange, label }: { options: { id: T; title: string; note: string; figure?: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="ut-choices" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={o.id === value} className="ut-choice" onClick={() => onChange(o.id)}>
          <span className="ut-choice__dot" aria-hidden />
          <span className="ut-choice__text">
            <span className="ut-label">{o.title}</span>
            <span className="ut-small">{o.note}</span>
          </span>
          {o.figure && <span className="ut-choice__fig">{o.figure}</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------------- Dialog: a sheet lifted over the chart ---------------- */
export function Dialog({ title, children, footer, onClose, inline = false }: { title: string; children: ReactNode; footer: ReactNode; onClose: () => void; inline?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (inline) return;
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [inline, onClose]);
  const sheet = (
    <div className="ut-dialog" role="dialog" aria-modal={!inline || undefined} aria-labelledby={titleId} tabIndex={-1} ref={ref}>
      <header className="ut-dialog__head">
        <h2 className="ut-heading" id={titleId}>{title}</h2>
        <button className="ut-iconbtn" aria-label="Close" onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="ut-dialog__body">{children}</div>
      <footer className="ut-dialog__foot">{footer}</footer>
    </div>
  );
  if (inline) return <div className="ut-dialog-stage">{sheet}</div>;
  return (
    <div className="ut-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {sheet}
    </div>
  );
}
