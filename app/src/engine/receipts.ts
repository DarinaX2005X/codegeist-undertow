// Receipts (PLAN engine 6). Every number is built from rows, one per issue and reason. Rows are rounded to tenths of
// an hour by largest remainder, so the number equals round(true total, 0.1 h) AND the sum of its receipts, exactly.
// Sums of numbers (unplanned total, leak) concatenate already rounded rows, so 212 = 168 + 44 holds on screen too.
import type { HoursSource, Measure, Receipt } from './types';
import type { Item } from './items';
import { cmpKey, round } from './util';

export interface Row {
  item: Item;
  weight: number;
  /** The issue's own hours behind this row, before the area weight. */
  hours: number;
  /** Part of those hours that come from worklogs, 0..1. */
  loggedFraction: number;
  /** Exact contribution before rounding. */
  exact: number;
  reason: string;
  /** Contribution in tenths of an hour, set by apportion(). */
  tenths: number;
}

export type RowInput = Omit<Row, 'tenths'>;

export function apportion(input: readonly RowInput[]): Row[] {
  const rows: Row[] = input.map((r) => ({ ...r, tenths: 0 }));
  if (!rows.length) return rows;
  let total = 0;
  for (const r of rows) total += r.exact;
  const target = Math.round(round(total * 10, 6));
  let given = 0;
  const fracs: { r: Row; frac: number }[] = [];
  for (const r of rows) {
    const scaled = round(Math.max(0, r.exact) * 10, 6);
    r.tenths = Math.floor(scaled);
    given += r.tenths;
    fracs.push({ r, frac: scaled - r.tenths });
  }
  let left = target - given;
  if (left > 0) {
    fracs.sort((a, b) => b.frac - a.frac || cmpKey(a.r.item.key, b.r.item.key));
    for (let i = 0; left > 0 && i < fracs.length; i++, left--) {
      const f = fracs[i];
      if (f) f.r.tenths += 1;
    }
  } else if (left < 0) {
    // only reachable through floating noise; take back from the smallest remainders that have something
    fracs.sort((a, b) => a.frac - b.frac || cmpKey(a.r.item.key, b.r.item.key));
    for (let i = 0; left < 0 && i < fracs.length; i++) {
      const f = fracs[i];
      if (f && f.r.tenths > 0) {
        f.r.tenths -= 1;
        left++;
      }
    }
  }
  return rows;
}

export function tenthsOf(rows: readonly Row[]): number {
  let t = 0;
  for (const r of rows) t += r.tenths;
  return t;
}

export interface SourceInfo {
  hoursSource: HoursSource;
  loggedShare: number;
}

/** Source of `all` hours of which `logged` come from worklogs. */
export function sourceFromHours(all: number, logged: number): SourceInfo {
  if (all <= 1e-9) return { hoursSource: 'logged', loggedShare: 1 };
  if (all - logged <= 1e-9) return { hoursSource: 'logged', loggedShare: 1 };
  if (logged <= 1e-9) return { hoursSource: 'estimate', loggedShare: 0 };
  return { hoursSource: 'mixed', loggedShare: Math.min(0.999, Math.max(0.001, round(logged / all, 3))) };
}

/**
 * Source of a number from its rows. A zero number says what its listed issues are; a zero number with no rows takes
 * `fallback` (the source of the hours it is part of), so an all-estimate site never shows "logged" on an empty number.
 */
export function sourceOf(rows: readonly Row[], fallback?: SourceInfo): SourceInfo {
  let all = 0;
  let logged = 0;
  for (const r of rows) {
    all += r.exact;
    logged += r.exact * r.loggedFraction;
  }
  if (all <= 1e-9) {
    if (!rows.length) return fallback ?? { hoursSource: 'logged', loggedShare: 1 };
    const anyEst = rows.some((r) => r.loggedFraction < 0.9999);
    const anyLog = rows.some((r) => r.loggedFraction > 0.0001);
    if (!anyEst) return { hoursSource: 'logged', loggedShare: 1 };
    return anyLog ? { hoursSource: 'mixed', loggedShare: 0.5 } : { hoursSource: 'estimate', loggedShare: 0 };
  }
  return sourceFromHours(all, logged);
}

function toReceipt(r: Row): Receipt {
  return {
    issueKey: r.item.key,
    summary: r.item.summary,
    kind: r.item.kind,
    hours: round(r.hours, 1),
    weight: round(r.weight, 4),
    contribution: r.tenths / 10,
    hoursSource: r.loggedFraction >= 0.9999 ? 'logged' : 'estimate',
    reason: r.reason,
  };
}

export function sortRows(rows: readonly Row[]): Row[] {
  return [...rows].sort((a, b) => b.tenths - a.tenths || b.exact - a.exact || cmpKey(a.item.key, b.item.key) || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
}

export function toMeasure(rows: readonly Row[], fallback?: SourceInfo): Measure {
  const src = sourceOf(rows, fallback);
  return { hours: tenthsOf(rows) / 10, hoursSource: src.hoursSource, loggedShare: src.loggedShare, receipts: sortRows(rows).map(toReceipt) };
}

/** The invariant the engine promises for every Measure: receipts sum to the number, exactly in tenths of an hour. */
export function receiptsBalance(m: Measure): boolean {
  let t = 0;
  for (const r of m.receipts) t += Math.round(r.contribution * 10);
  return t === Math.round(m.hours * 10);
}
