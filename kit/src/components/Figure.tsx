import type { ReactNode } from 'react';
import { fmtHours, fmtShare } from '../data/derive';
import { IconDown, IconUp } from './Icons';

/*
  A figure is never alone. It carries what it measures (caption), its unit,
  what it is compared with, and where the hours come from.
  Hours from worklogs are written plain; hours estimated from time in status
  get a dashed rule under the number (on a chart, dashed means approximate)
  and the word in the basis line. Pressing a figure opens its receipts.
*/
export type FigureSize = 'xl' | 'l' | 'm';

export interface FigureProps {
  value: number;
  unit?: string;
  size?: FigureSize;
  caption?: ReactNode;
  /** share of the value that comes from worklogs, 0..1. Omit for non-hour figures. */
  loggedShare?: number;
  compare?: { value: number; label: string; lowerIsBetter?: boolean };
  /** opens the issues the figure is counted from */
  onOpen?: () => void;
  openLabel?: string;
  format?: (n: number) => string;
}

export function basisText(share: number) {
  if (share >= 0.995) return 'all from worklogs';
  if (share <= 0.005) return 'estimated from time in status, no worklogs';
  return `${fmtShare(share)} from worklogs, the rest estimated from time in status`;
}

export function Figure({ value, unit = 'h', size = 'l', caption, loggedShare, compare, onOpen, openLabel, format = fmtHours }: FigureProps) {
  const estimated = loggedShare !== undefined && loggedShare < 0.995;
  const num = (
    <span className={`ut-figure__num ut-fig-${size}`} data-estimated={estimated || undefined}>
      {format(value)}
      <span className="ut-figure__unit">{unit}</span>
    </span>
  );
  let cmp: ReactNode = null;
  if (compare) {
    const diff = value - compare.value;
    const lowerIsBetter = compare.lowerIsBetter ?? true;
    const worse = lowerIsBetter ? diff > 0 : diff < 0;
    const same = Math.abs(diff) < 0.05 * Math.max(1, compare.value);
    cmp = (
      <span className="ut-figure__cmp" data-dir={same ? 'same' : worse ? 'worse' : 'better'}>
        {!same && (diff > 0 ? <IconUp size={14} /> : <IconDown size={14} />)}
        {same
          ? `about the same as ${compare.label}`
          : `${format(Math.abs(Math.round(diff * 10) / 10))} ${unit} ${diff > 0 ? 'more' : 'fewer'} than ${compare.label}`}
      </span>
    );
  }
  return (
    <div className={`ut-figure ut-figure--${size}`}>
      {onOpen ? (
        <button className="ut-figure__open" onClick={onOpen} aria-label={openLabel}>
          {num}
        </button>
      ) : (
        num
      )}
      {caption && <p className="ut-figure__caption">{caption}</p>}
      {cmp}
      {loggedShare !== undefined && <p className="ut-figure__basis">{basisText(loggedShare)}</p>}
    </div>
  );
}
