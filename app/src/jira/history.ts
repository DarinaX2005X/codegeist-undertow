// Status history: which statuses are "in progress" or "done", and what an issue's changelog says about when it was
// worked on, finished and reopened. Pure functions over Jira JSON; the sync fetches the changelogs.
import type { ChangelogEntry, JiraStatus } from './types';

export type StatusCat = 'new' | 'indeterminate' | 'done';

export interface StatusCatalog {
  byId: Record<string, StatusCat>;
  /** Lower-cased status names, for changelog entries that carry only the name. */
  byName: Record<string, StatusCat>;
}

export const EMPTY_CATALOG: StatusCatalog = { byId: {}, byName: {} };

export function toCat(key: string | undefined): StatusCat | undefined {
  return key === 'new' || key === 'indeterminate' || key === 'done' ? key : undefined;
}

export function catalogFrom(statuses: readonly JiraStatus[]): StatusCatalog {
  const cat: StatusCatalog = { byId: {}, byName: {} };
  for (const s of statuses) {
    const c = toCat(s.statusCategory?.key);
    if (!c) continue;
    if (s.id) cat.byId[s.id] = c;
    if (s.name) cat.byName[s.name.trim().toLowerCase()] = c;
  }
  return cat;
}

export function categoryOf(catalog: StatusCatalog, id?: string | null, name?: string | null): StatusCat | undefined {
  if (id && catalog.byId[id]) return catalog.byId[id];
  if (name) return catalog.byName[name.trim().toLowerCase()];
  return undefined;
}

/** Names of the statuses in the done category, for the JQL `status CHANGED FROM "<name>"`. */
export function doneStatusNames(catalog: StatusCatalog, names: Iterable<string>): string[] {
  const out: string[] = [];
  for (const n of names) if (catalog.byName[n.trim().toLowerCase()] === 'done') out.push(n);
  return out;
}

/** Jira writes "2026-03-02T10:15:00.000+0000"; normalise to ISO 8601 UTC with a trailing Z. */
export function toIsoUtc(s: string | number): string {
  // changelog/bulkfetch on real sites (PLAT on unqf) sends `created` as epoch milliseconds, not a string
  if (typeof s === 'number') {
    if (!Number.isFinite(s)) throw new Error(`Jira sent a date Undertow cannot read: ${s}`);
    return new Date(s).toISOString();
  }
  const fixed = String(s).replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const t = Date.parse(fixed);
  if (Number.isNaN(t)) throw new Error(`Jira sent a date Undertow cannot read: ${s}`);
  return new Date(t).toISOString();
}

export interface HistoryInterval {
  from: string;
  /** null = still in progress now. */
  to: string | null;
  assigneeId?: string;
}

export interface History {
  intervals: HistoryInterval[];
  reopenedAt: string[];
  /** Last transition into a done-category status. */
  lastDoneAt?: string;
}

export interface HistoryStart {
  /** Category and assignee the issue has now; used when the changelog has no earlier information. */
  currentCat: StatusCat;
  currentAssigneeId?: string;
  createdAt: string;
}

interface Ev {
  at: number;
  iso: string;
  status?: { fromCat?: StatusCat; toCat?: StatusCat };
  assignee?: { from?: string; to?: string };
}

/**
 * Walks the changelog (status and assignee changes) once, oldest first. Intervals are the stretches spent in an
 * In Progress category status, cut again whenever the assignee changes so each slice belongs to one person.
 * A reopen is a transition out of a done-category status into a non-done one.
 */
export function analyseHistory(entries: readonly ChangelogEntry[], catalog: StatusCatalog, start: HistoryStart): History {
  const events: Ev[] = [];
  for (const e of entries) {
    const iso = toIsoUtc(e.created);
    const at = Date.parse(iso);
    for (const it of e.items) {
      const field = (it.fieldId ?? it.field ?? '').toLowerCase();
      if (field === 'status') {
        events.push({
          at,
          iso,
          status: { fromCat: categoryOf(catalog, it.from, it.fromString), toCat: categoryOf(catalog, it.to, it.toString) },
        });
      } else if (field === 'assignee') {
        events.push({ at, iso, assignee: { from: it.from ?? undefined, to: it.to ?? undefined } });
      }
    }
  }
  events.sort((a, b) => a.at - b.at);

  const firstStatus = events.find((e) => e.status);
  const firstAssignee = events.find((e) => e.assignee);
  let cat: StatusCat = firstStatus ? (firstStatus.status?.fromCat ?? 'new') : start.currentCat;
  let assignee: string | undefined = firstAssignee ? firstAssignee.assignee?.from : start.currentAssigneeId;
  let since = start.createdAt;

  const intervals: HistoryInterval[] = [];
  const reopenedAt: string[] = [];
  let lastDoneAt: string | undefined;
  const close = (to: string): void => {
    if (cat === 'indeterminate' && Date.parse(to) > Date.parse(since)) {
      intervals.push({ from: since, to, ...(assignee ? { assigneeId: assignee } : {}) });
    }
  };

  for (const ev of events) {
    if (ev.status) {
      close(ev.iso);
      const next = ev.status.toCat ?? cat;
      if (cat === 'done' && next !== 'done') reopenedAt.push(ev.iso);
      if (next === 'done' && cat !== 'done') lastDoneAt = ev.iso;
      cat = next;
      since = ev.iso;
    } else if (ev.assignee) {
      close(ev.iso);
      assignee = ev.assignee.to;
      since = ev.iso;
    }
  }
  if (cat === 'indeterminate') {
    intervals.push({ from: since, to: null, ...(assignee ? { assigneeId: assignee } : {}) });
  }
  return { intervals, reopenedAt, ...(lastDoneAt ? { lastDoneAt } : {}) };
}
