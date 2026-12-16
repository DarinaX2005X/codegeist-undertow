// A choice from a list (a Jira project, a Confluence space, a currency): the kit's fact chip and menu, with a label
// above it like a field. Keyboard: arrows move, Enter picks, Escape closes; the open menu keeps focus.
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { IconCheck, IconChevronDown } from '@kit';

export interface ChooseOption {
  id: string;
  label: string;
  note?: string;
}

export function Choose({
  label, options, value, onChange, icon, hint, placeholder = 'Choose', disabled,
}: {
  label: string; options: ChooseOption[]; value: string | undefined; onChange: (id: string) => void;
  icon?: ReactNode; hint?: ReactNode; placeholder?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const current = options.find((o) => o.id === value);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, options.findIndex((o) => o.id === value)));
    list.current?.focus();
    const onDoc = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const chip = () => root.current?.querySelector<HTMLElement>('.ut-chip');
  const pick = (i: number) => {
    const o = options[i];
    if (o) onChange(o.id);
    setOpen(false);
    chip()?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Home') {e.preventDefault(); setActive(0);}
    if (e.key === 'End') {e.preventDefault(); setActive(Math.max(0,options.length-1));}
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(options.length - 1, a + 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); chip()?.focus(); }
    if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className="ut-field uc-choose" ref={root}>
      <span className="ut-label" id={`${id}-l`}>{label}</span>
      <div className="ut-picker uc-choose__picker">
        <button
          type="button"
          className="ut-chip uc-choose__chip"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open?id:undefined}
          aria-labelledby={`${id}-l ${id}-v`}
          aria-disabled={disabled || undefined}
          data-open={open || undefined}
          onClick={() => !disabled && setOpen((o) => !o)}
          onKeyDown={(e) => { if (e.key === 'ArrowDown' && !disabled) { e.preventDefault(); setOpen(true); } }}
        >
          {icon}
          <span className="ut-chip__text" id={`${id}-v`}>
            <span className="ut-chip__main">{current?.label ?? placeholder}</span>
            {current?.note && <span className="ut-chip__note">{current.note}</span>}
          </span>
          <IconChevronDown size={16} />
        </button>
        {open && (
          <ul className="ut-menu uc-choose__menu" role="listbox" id={id} tabIndex={-1} ref={list} onKeyDown={onKey} aria-labelledby={`${id}-l`} aria-activedescendant={`${id}-${active}`}>
            {!options.length && <li className="ut-small">No available options</li>}
            {options.map((o, i) => (
              <li
                key={o.id}
                id={`${id}-${i}`}
                role="option"
                aria-selected={o.id === value}
                data-active={i === active || undefined}
                className="ut-menu__row"
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(i)}
              >
                <span className="ut-menu__mark">{o.id === value && <IconCheck size={16} />}</span>
                <span className="ut-menu__label">{o.label}</span>
                {o.note && <span className="ut-menu__note">{o.note}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {hint && <div className="ut-small">{hint}</div>}
    </div>
  );
}
