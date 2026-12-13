// Periods: last N days (day-aligned, today included), calendar quarters, custom date ranges. Pure, `now` passed in.
import type { PeriodInfo, PeriodKey } from './types';
import { DAY, EngineError, fmtDate, startOfUtcDay, toIso, toMs } from './util';

const ROLLING: Record<string, number> = { 'last-30d': 30, 'last-90d': 90, 'last-180d': 180 };

export interface PeriodBounds extends PeriodInfo {
  fromMs: number;
  toMs: number;
}

/** [from, to) in UTC. "Last 90 days" ends at the end of today, so the map of a day does not change by the minute. */
export function periodBounds(key: PeriodKey | string, now: string): PeriodBounds {
  const nowMs = toMs(now);
  let fromMs: number;
  let toMsV: number;
  let label: string;
  const k = String(key);
  const days = ROLLING[k];
  if (days !== undefined) {
    toMsV = startOfUtcDay(nowMs) + DAY;
    fromMs = toMsV - days * DAY;
    label = `Last ${days} days`;
  } else if (/^q:\d{4}-Q[1-4]$/.test(k)) {
    const y = Number(k.slice(2, 6));
    const q = Number(k.slice(-1));
    fromMs = Date.UTC(y, (q - 1) * 3, 1);
    toMsV = Date.UTC(y, q * 3, 1);
    label = `Q${q} ${y}`;
  } else if (/^custom:\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}$/.test(k)) {
    const a = k.slice(7, 17);
    const b = k.slice(18, 28);
    fromMs = parseDay(a);
    toMsV = parseDay(b) + DAY; // the end date is included
    if (toMsV <= fromMs) throw new EngineError('INVALID_INPUT', `The period ends before it starts: ${k}`);
    if (toMsV - fromMs > 3 * 366 * DAY) throw new EngineError('INVALID_INPUT', 'A custom period can be at most three years long');
    const sameYear = new Date(fromMs).getUTCFullYear() === new Date(toMsV - DAY).getUTCFullYear();
    label = `${fmtDate(fromMs, !sameYear)} – ${fmtDate(toMsV - DAY)}`;
  } else {
    throw new EngineError('INVALID_INPUT', `Unknown period: ${k}. Use last-30d, last-90d, last-180d, q:2026-Q3 or custom:2026-01-01_2026-03-31`);
  }
  return { key: k as PeriodKey, from: toIso(fromMs), to: toIso(toMsV), label, fromMs, toMs: toMsV };
}

function parseDay(s: string): number {
  const t = Date.parse(`${s}T00:00:00.000Z`);
  if (Number.isNaN(t) || toIso(t).slice(0, 10) !== s) throw new EngineError('INVALID_INPUT', `Not a date: ${s}`);
  return t;
}

export function periodRange(key: PeriodKey, now: string): PeriodInfo {
  const b = periodBounds(key, now);
  return { key: b.key, from: b.from, to: b.to, label: b.label };
}

export function isPeriodKey(s: string): s is PeriodKey {
  try {
    periodBounds(s, '2026-01-01T00:00:00.000Z');
    return true;
  } catch {
    return false;
  }
}

/** The periods the sync snapshots: rolling 30/90/180 days and the last four completed calendar quarters. */
export function standardPeriodKeys(now: string): PeriodKey[] {
  const d = new Date(toMs(now));
  let y = d.getUTCFullYear();
  let q = Math.floor(d.getUTCMonth() / 3) + 1;
  const quarters: PeriodKey[] = [];
  for (let i = 0; i < 4; i++) {
    q -= 1;
    if (q === 0) {
      q = 4;
      y -= 1;
    }
    quarters.push(`q:${y}-Q${q as 1 | 2 | 3 | 4}`);
  }
  return ['last-30d', 'last-90d', 'last-180d', ...quarters];
}
