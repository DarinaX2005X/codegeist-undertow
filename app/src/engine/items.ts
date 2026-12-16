// Items: the units the engine counts. A sub-task rolls its slices into its parent and takes the parent's kind and
// areas; epics are not items (they can be areas). Facts are sorted first, so input order never changes the output.
import type { IssueFact, Kind } from './types';
import { isCappedSlice } from './estimate';
import { cmp, cmpKey, toMs } from './util';

/** Does any capped estimate slice of the item fall inside [a, b)? */
export function cappedIn(item: Item, a: number, b: number): boolean {
  return item.slices.some((s) => s.capped && s.end > a && s.start < b);
}

export interface Slice {
  start: number;
  end: number;
  hours: number;
  logged: boolean;
  /** From an in-progress stretch the estimate rule capped at 10 working days. */
  capped: boolean;
}

export interface Item {
  fact: IssueFact;
  key: string;
  summary: string;
  kind: Kind;
  typeName: string;
  slices: Slice[];
  subtaskKeys: string[];
  firstReopen?: number;
  reopenCount: number;
  doneAt?: number;
  points?: number;
  hoursSource: 'logged' | 'estimate';
}

export function isEpic(f: IssueFact): boolean {
  return f.typeName.trim().toLowerCase() === 'epic';
}

export function sortFacts(facts: readonly IssueFact[]): IssueFact[] {
  return [...facts].sort((a, b) => cmpKey(a.key, b.key) || cmp(a.id, b.id));
}

export interface ItemSet {
  items: Item[];
  byKey: Map<string, Item>;
  /** Epic key -> epic summary, for areas built from epics. */
  epicNames: Map<string, string>;
}

export function buildItems(facts: readonly IssueFact[]): ItemSet {
  const sorted = sortFacts(facts);
  const byId = new Map<string, IssueFact>();
  for (const f of sorted) if (!byId.has(f.id)) byId.set(f.id, f);
  const epicNames = new Map<string, string>();
  for (const f of sorted) if (isEpic(f)) epicNames.set(f.key, f.summary);

  // root of a fact: follow sub-task parents that are in the set and are not epics
  const rootOf = (f: IssueFact): IssueFact => {
    let cur = f;
    const seen = new Set<string>([f.id]);
    while (cur.parentId) {
      const p = byId.get(cur.parentId);
      if (!p || isEpic(p) || seen.has(p.id)) break;
      seen.add(p.id);
      cur = p;
    }
    return cur;
  };

  const members = new Map<string, IssueFact[]>();
  for (const f of sorted) {
    if (isEpic(f)) continue;
    const r = rootOf(f);
    if (isEpic(r)) continue;
    const list = members.get(r.id);
    if (list) list.push(f);
    else members.set(r.id, [f]);
  }

  const items: Item[] = [];
  const byKey = new Map<string, Item>();
  for (const f of sorted) {
    const group = members.get(f.id);
    if (!group || group[0] !== f) continue; // f is a root only if it leads its own group
    const slices: Slice[] = [];
    for (const m of group) {
      for (const s of [...m.slices].sort((a, b) => cmp(a.started, b.started) || cmp(a.id, b.id))) {
        if (!(s.seconds > 0)) continue;
        const start = toMs(s.started);
        slices.push({ start, end: start + s.seconds * 1000, hours: s.seconds / 3600, logged: s.source === 'worklog', capped: isCappedSlice(s) });
      }
    }
    slices.sort((a, b) => a.start - b.start || a.end - b.end || Number(a.logged) - Number(b.logged));
    const reopens = f.reopenedAt.map(toMs).sort((a, b) => a - b);
    const anyEstimate = slices.some((s) => !s.logged);
    const item: Item = {
      fact: f,
      key: f.key,
      summary: f.summary,
      kind: f.kind,
      typeName: f.typeName,
      slices,
      subtaskKeys: group.slice(1).map((m) => m.key),
      firstReopen: reopens[0],
      reopenCount: reopens.length,
      doneAt: f.doneAt ? toMs(f.doneAt) : undefined,
      points: typeof f.points === 'number' && f.points > 0 ? f.points : undefined,
      hoursSource: slices.length ? (anyEstimate ? 'estimate' : 'logged') : f.hoursSource,
    };
    items.push(item);
    byKey.set(item.key, item);
  }
  // sub-task keys resolve to their parent item (incident links may point at a sub-task)
  for (const f of sorted) {
    if (byKey.has(f.key) || isEpic(f)) continue;
    const r = rootOf(f);
    const it = byKey.get(r.key);
    if (it) byKey.set(f.key, it);
  }
  return { items, byKey, epicNames };
}

export interface Hours {
  h: number;
  logged: number;
}

/** Hours of an item's slices inside [a, b); a slice crossing a boundary counts pro rata. */
export function hoursIn(item: Item, a: number, b: number): Hours {
  let h = 0;
  let logged = 0;
  for (const s of item.slices) {
    if (s.end <= a || s.start >= b) continue;
    const part = s.start >= a && s.end <= b ? s.hours : (s.hours * (Math.min(s.end, b) - Math.max(s.start, a))) / (s.end - s.start);
    h += part;
    if (s.logged) logged += part;
  }
  return { h, logged };
}

/** Adds an item's hours inside [a, b) to weekly buckets that start at weekStarts[0] and are 7 days long. */
export function addWeekly(item: Item, a: number, b: number, week0: number, weeks: number, weight: number, into: number[]): void {
  const WEEK = 7 * 86_400_000;
  for (const s of item.slices) {
    const lo = Math.max(s.start, a);
    const hi = Math.min(s.end, b);
    if (hi <= lo) continue;
    let t = lo;
    while (t < hi) {
      const w = Math.floor((t - week0) / WEEK);
      const wEnd = week0 + (w + 1) * WEEK;
      const segEnd = Math.min(hi, wEnd);
      if (w >= 0 && w < weeks) into[w] = (into[w] ?? 0) + (weight * s.hours * (segEnd - t)) / (s.end - s.start);
      t = segEnd;
    }
  }
}
