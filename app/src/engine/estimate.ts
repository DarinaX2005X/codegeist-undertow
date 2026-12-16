// The estimate rule for issues with no worklogs (PLAN "Normalized input"): time in an In Progress status counts only
// Mon–Fri, 09:00–17:00 local time (8 working hours a day); for each assignee, every working moment is split equally
// between that assignee's issues in progress at that moment; unassigned intervals are not split.
// One uninterrupted stretch in progress counts at most 10 working days: an issue forgotten "In Progress" for a year is
// not a year of work. A stretch still open stops at the issue's last update. Slices of a capped stretch carry
// ":capped" in their id, so receipts can say so ("capped at 10 working days in progress").
// The Jira adapter and the sample generator both call this, so "estimate" means the same everywhere.
import type { WorkSlice } from './types';
import { DAY, HOUR, cmp, toDateOnly, toIso, toMs } from './util';

export const MAX_STRETCH_WORKING_DAYS = 10;
export const CAPPED_MARK = ':capped';

export interface StatusInterval {
  issueId: string;
  /** Assignee during the interval; undefined = unassigned (not split). */
  assigneeId?: string;
  from: string;
  /** End of the interval; for an issue still in progress pass `now` and set `open`. */
  to: string;
  /** The issue is still in this status: the stretch ends at `updatedAt` (its last update) when that is earlier. */
  open?: boolean;
  /** The issue's last update (Jira `updated`). */
  updatedAt?: string;
}

/** True when a slice came from a stretch the 10-working-day cap shortened. */
export function isCappedSlice(s: Pick<WorkSlice, 'id' | 'source'>): boolean {
  return s.source === 'status' && s.id.includes(CAPPED_MARK);
}

export interface EstimateOptions {
  /** Site timezone as a fixed offset from UTC in minutes (e.g. 120 for UTC+2). Default 0 (UTC). */
  utcOffsetMinutes?: number;
  workdayStartHour?: number;
  hoursPerDay?: number;
}

interface Iv {
  issueId: string;
  from: number;
  to: number;
  capped: boolean;
}

/**
 * The moment the stretch has used up 10 working days' worth of working hours (10 × 8 h), or undefined when it ends
 * before that. Counted in hours, not calendar days, so a partial first day does not use up a whole day and the same
 * local working time gives the same cap in every time zone.
 */
function capEnd(from: number, to: number, offset: number, startHour: number, perDay: number, maxDays: number): number | undefined {
  const limit = maxDays * perDay * HOUR;
  let used = 0;
  for (let dayLocal = Math.floor((from + offset) / DAY) * DAY; dayLocal - offset < to; dayLocal += DAY) {
    const dow = new Date(dayLocal).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const a = Math.max(from, dayLocal - offset + startHour * HOUR);
    const b = Math.min(to, dayLocal - offset + (startHour + perDay) * HOUR);
    if (b <= a) continue;
    if (used + (b - a) >= limit) {
      const end = a + (limit - used);
      return end < to ? end : undefined;
    }
    used += b - a;
  }
  return undefined;
}

/** WorkSlices with source 'status', one per issue per working day, keyed by issueId. */
export function estimateSlices(intervals: readonly StatusInterval[], opts: EstimateOptions = {}): Record<string, WorkSlice[]> {
  const offset = (opts.utcOffsetMinutes ?? 0) * 60_000;
  const startHour = opts.workdayStartHour ?? 9;
  const perDay = opts.hoursPerDay ?? 8;

  // group by assignee; each unassigned interval is its own group (never split with anything)
  const groups = new Map<string, { assigneeId?: string; ivs: Iv[] }>();
  const sorted = [...intervals].sort((a, b) => cmp(a.issueId, b.issueId) || cmp(a.from, b.from) || cmp(a.to, b.to));
  sorted.forEach((iv, n) => {
    const from = toMs(iv.from);
    let to = toMs(iv.to);
    if (iv.open && iv.updatedAt) to = Math.min(to, toMs(iv.updatedAt));
    if (!(to > from)) return;
    const cut = capEnd(from, to, offset, startHour, perDay, MAX_STRETCH_WORKING_DAYS);
    const capped = cut !== undefined;
    if (cut !== undefined) to = cut;
    const gk = iv.assigneeId ? `a:${iv.assigneeId}` : `u:${n}`;
    let g = groups.get(gk);
    if (!g) {
      g = { assigneeId: iv.assigneeId, ivs: [] };
      groups.set(gk, g);
    }
    g.ivs.push({ issueId: iv.issueId, from, to, capped });
  });

  // per issue per local day: seconds and the first moment counted
  const acc = new Map<string, { issueId: string; day: string; start: number; ms: number; authorId?: string; capped: boolean }>();
  for (const gk of [...groups.keys()].sort(cmp)) {
    const g = groups.get(gk);
    if (!g) continue;
    const lo = Math.min(...g.ivs.map((i) => i.from));
    const hi = Math.max(...g.ivs.map((i) => i.to));
    // local midnight of the first day, as a UTC instant
    let dayLocal = Math.floor((lo + offset) / DAY) * DAY;
    for (; dayLocal - offset < hi; dayLocal += DAY) {
      const dow = new Date(dayLocal).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      const ws = dayLocal - offset + startHour * HOUR;
      const we = ws + perDay * HOUR;
      const active = g.ivs.filter((i) => i.from < we && i.to > ws);
      if (!active.length) continue;
      const cuts = new Set<number>([ws, we]);
      for (const i of active) {
        if (i.from > ws) cuts.add(i.from);
        if (i.to < we) cuts.add(i.to);
      }
      const points = [...cuts].sort((a, b) => a - b);
      for (let p = 0; p + 1 < points.length; p++) {
        const a = points[p] ?? 0;
        const b = points[p + 1] ?? 0;
        const covering = active.filter((i) => i.from <= a && i.to >= b);
        const ids = [...new Set(covering.map((i) => i.issueId))].sort(cmp);
        if (!ids.length) continue;
        const cappedIds = new Set(covering.filter((i) => i.capped).map((i) => i.issueId));
        const share = (b - a) / ids.length;
        for (const id of ids) {
          const k = `${id}|${toDateOnly(dayLocal)}|${g.assigneeId ?? ''}`;
          const cur = acc.get(k);
          if (cur) {
            cur.ms += share;
            cur.capped ||= cappedIds.has(id);
          } else acc.set(k, { issueId: id, day: toDateOnly(dayLocal), start: a, ms: share, authorId: g.assigneeId, capped: cappedIds.has(id) });
        }
      }
    }
  }

  const out: Record<string, WorkSlice[]> = {};
  for (const k of [...acc.keys()].sort(cmp)) {
    const v = acc.get(k);
    if (!v) continue;
    const seconds = Math.round(v.ms / 1000);
    if (seconds <= 0) continue;
    const list = (out[v.issueId] ??= []);
    list.push({
      id: `${v.issueId}:est:${v.day}${v.authorId ? `:${v.authorId}` : ''}${v.capped ? CAPPED_MARK : ''}`,
      started: toIso(v.start),
      seconds,
      source: 'status',
      ...(v.authorId ? { authorId: v.authorId } : {}),
    });
  }
  for (const id of Object.keys(out)) out[id]?.sort((a, b) => cmp(a.started, b.started) || cmp(a.id, b.id));
  return out;
}
