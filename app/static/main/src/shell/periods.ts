// The periods the picker offers and the period each one is compared with. Uses the engine's own period rules
// (pure functions, no data), so the screens and the engine agree on every boundary.
import type { PeriodKey } from '@engine-types';
import { isPeriodKey, periodBounds, standardPeriodKeys } from '../../../../src/engine/period';
import { rangeText } from '../api/adapter';

export interface PeriodChoice {
  id: PeriodKey;
  label: string;
  range: string;
}

export function periodChoices(now: string): PeriodChoice[] {
  return standardPeriodKeys(now).map((k) => {
    const b = periodBounds(k, now);
    return { id: k, label: b.label, range: rangeText(b.from, b.to) };
  });
}

export function validPeriod(s: string | null | undefined): PeriodKey | null {
  return s && isPeriodKey(s) ? (s as PeriodKey) : null;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The period of the same length just before, and how to name it: "the 90 days before", "Q2 2026". */
export function previousPeriod(key: PeriodKey, now: string): { key: PeriodKey; label: string } {
  const k = String(key);
  const rolling = /^last-(\d+)d$/.exec(k);
  if (rolling) {
    const b = periodBounds(key, now);
    const n = Number(rolling[1]);
    return { key: `custom:${day(b.fromMs - n * 86_400_000)}_${day(b.fromMs - 86_400_000)}`, label: `the ${n} days before` };
  }
  const q = /^q:(\d{4})-Q([1-4])$/.exec(k);
  if (q) {
    let y = Number(q[1]);
    let n = Number(q[2]) - 1;
    if (n === 0) {
      n = 4;
      y -= 1;
    }
    return { key: `q:${y}-Q${n as 1 | 2 | 3 | 4}`, label: `Q${n} ${y}` };
  }
  const b = periodBounds(key, now);
  const len = b.toMs - b.fromMs;
  return { key: `custom:${day(b.fromMs - len)}_${day(b.fromMs - 86_400_000)}`, label: 'the period before' };
}
