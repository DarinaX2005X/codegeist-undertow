// The estimate rule for issues with no worklogs (PLAN "Normalized input"): time in an In Progress status counts only
// Mon–Fri, 09:00–17:00 local time (8 working hours a day); for each assignee, every working moment is split equally
// between that assignee's issues in progress at that moment; unassigned intervals are not split.
// The Jira adapter and the sample generator both call this, so "estimate" means the same everywhere.
import type { WorkSlice } from './types';
import { DAY, HOUR, cmp, toDateOnly, toIso, toMs } from './util';

export interface StatusInterval {
  issueId: string;
  /** Assignee during the interval; undefined = unassigned (not split). */
  assigneeId?: string;
  from: string;
  /** End of the interval; pass `now` for an issue still in progress. */
  to: string;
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
    const to = toMs(iv.to);
    if (!(to > from)) return;
    const gk = iv.assigneeId ? `a:${iv.assigneeId}` : `u:${n}`;
    let g = groups.get(gk);
    if (!g) {
      g = { assigneeId: iv.assigneeId, ivs: [] };
      groups.set(gk, g);
    }
    g.ivs.push({ issueId: iv.issueId, from, to });
  });

  // per issue per local day: seconds and the first moment counted
  const acc = new Map<string, { issueId: string; day: string; start: number; ms: number; authorId?: string }>();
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
        const ids = [...new Set(active.filter((i) => i.from <= a && i.to >= b).map((i) => i.issueId))].sort(cmp);
        if (!ids.length) continue;
        const share = (b - a) / ids.length;
        for (const id of ids) {
          const k = `${id}|${toDateOnly(dayLocal)}|${g.assigneeId ?? ''}`;
          const cur = acc.get(k);
          if (cur) cur.ms += share;
          else acc.set(k, { issueId: id, day: toDateOnly(dayLocal), start: a, ms: share, authorId: g.assigneeId });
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
      id: `${v.issueId}:est:${v.day}${v.authorId ? `:${v.authorId}` : ''}`,
      started: toIso(v.start),
      seconds,
      source: 'status',
      ...(v.authorId ? { authorId: v.authorId } : {}),
    });
  }
  for (const id of Object.keys(out)) out[id]?.sort((a, b) => cmp(a.started, b.started) || cmp(a.id, b.id));
  return out;
}
