// What a set of projects holds, before anything is read: counts by type and label, the coverage of each way of
// finding areas, worklogs or status history, and when the projects were last active. Shared by settings and the
// first run, so both say the same thing about the same projects.
import { useEffect, useState } from 'react';
import type { ScopePreview } from '@contract';
import type { Kind, PeriodKey, Settings } from '@engine-types';
import { api } from '../api/client';
import { dateText } from '../api/adapter';

const DAY = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export type ScopeState = { status: 'idle' | 'loading' } | { status: 'ok'; data: ScopePreview } | { status: 'off'; message: string };

/** Counts for the chosen projects; absent (not invented) when the call does not answer. */
export function useScope(projectKeys: string[], lookbackDays: number): ScopeState {
  const [st, setSt] = useState<ScopeState>({ status: 'idle' });
  const key = `${[...projectKeys].sort().join(',')}|${lookbackDays}`;
  useEffect(() => {
    if (!projectKeys.length) {
      setSt({ status: 'idle' });
      return;
    }
    let off = false;
    setSt({ status: 'loading' });
    const t = setTimeout(() => {
      api('previewScope', { projectKeys, lookbackDays }).then((r) => {
        if (off) return;
        setSt(r.ok ? { status: 'ok', data: r.data } : { status: 'off', message: r.error.message });
      });
    }, 300);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

/** True when nothing in the projects moved within the last `withinDays` days. */
export function isQuiet(p: ScopePreview, now: string, withinDays = 90): boolean {
  return !!p.lastActivity && Date.parse(now) - Date.parse(p.lastActivity) > withinDays * DAY;
}

/** The 90 days of activity that end at the projects' last activity, as a period key the engine knows. */
export function anchoredPeriod(lastActivity: string): { key: PeriodKey; label: string } {
  const end = Date.parse(lastActivity);
  const from = end - 89 * DAY;
  return { key: `custom:${day(from)}_${day(end)}` as PeriodKey, label: `the 90 days of activity ending ${dateText(lastActivity)}, ${new Date(end).getUTCFullYear()}` };
}

/** A lookback long enough to reach the projects' last 90 days of activity (and never shorter than a year). */
export function lookbackToReach(lastActivity: string, now: string): number {
  const days = Math.ceil((Date.parse(now) - Date.parse(lastActivity)) / DAY) + 95;
  return Math.min(3650, Math.max(365, Math.ceil(days / 30) * 30));
}

export const KINDS: { kind: Kind; title: string; what: string }[] = [
  { kind: 'bug', title: 'Bugs', what: 'Fixing what broke. Counted as lost.' },
  { kind: 'incident', title: 'Incidents', what: 'Outages and their follow-up. Counted as lost.' },
  { kind: 'feature', title: 'Features', what: 'Planned work. Only the hours beyond a typical feature count, and only when the difference is clear.' },
  { kind: 'debt', title: 'Paying down debt', what: 'Refactoring and cleanup. Shown apart as invested, never as lost.' },
];

/** About how many issues a kind's choice catches: the sum of the counts of its types and labels (an issue can match both). */
export function caught(km: Settings['kindMap'][Kind], p: ScopePreview | null): number | null {
  if (!p) return null;
  const t = new Map(p.types.map((x) => [x.name.toLowerCase(), x.count]));
  const l = new Map(p.labels.map((x) => [x.name.toLowerCase(), x.count]));
  return km.types.reduce((s, x) => s + (t.get(x.toLowerCase()) ?? 0), 0) + km.labels.reduce((s, x) => s + (l.get(x.toLowerCase()) ?? 0), 0);
}

export const n = (x: number) => x.toLocaleString('en-US');

/** Which way of finding areas "Automatic" would take for these projects, and why (the engine's rule: components from 50%). */
export function autoChoice(p: ScopePreview, s: Pick<Settings, 'labelPrefix' | 'areaLabels'>): { source: 'component' | 'epic' | 'label'; reason: string } {
  const total = Math.max(p.inLookback, 1);
  const comp = p.components.withComponent / total;
  const epic = p.components.withEpic / total;
  const label = (p.components.withAreaLabel ?? 0) / total;
  const pc = (x: number) => `${Math.round(x * 100)}%`;
  if (comp >= 0.5) return { source: 'component', reason: `${pc(comp)} of the issues have a component, so each component is an area.` };
  if (epic >= 0.5) return { source: 'epic', reason: `Only ${pc(comp)} have a component, but ${pc(epic)} sit under an epic, so each epic is an area.` };
  if ((s.labelPrefix || s.areaLabels?.length) && label > 0 && label >= Math.max(comp, epic)) return { source: 'label', reason: `${pc(label)} carry one of your area labels.` };
  if (epic > comp) return { source: 'epic', reason: `Epics cover the most issues (${pc(epic)}); components only ${pc(comp)}.` };
  return { source: 'component', reason: `Components cover the most issues (${pc(comp)}); the rest go to “No area”.` };
}
