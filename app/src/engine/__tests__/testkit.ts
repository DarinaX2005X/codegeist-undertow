// Tiny builders for hand-computed engine tests. Every expectation in the tests is worked out from these inputs by hand.
import type { IssueFact, Kind, Measure, Settings, WorkSlice } from '../types';

export const NOW = '2026-12-09T12:00:00.000Z'; // a Wednesday
/** October 2026: Thu 1 Oct .. Sat 31 Oct. */
export const OCT = 'custom:2026-10-01_2026-10-31' as const;

export function settings(over: Partial<Settings> = {}): Settings {
  return {
    version: 1,
    projectKeys: [],
    lookbackDays: 365,
    areaSource: 'component',
    kindMap: {
      feature: { types: ['Story'], labels: [] },
      bug: { types: ['Bug'], labels: [] },
      incident: { types: ['Incident'], labels: ['incident'] },
      debt: { types: [], labels: ['tech-debt'] },
      other: { types: [], labels: [] },
    },
    defaultPeriod: 'last-90d',
    afterWindowWeeks: 6,
    ...over,
  };
}

let sliceSeq = 0;

/** A worklog of `hours` starting at `started`. */
export function wl(started: string, hours: number): WorkSlice {
  sliceSeq += 1;
  return { id: `w${sliceSeq}`, started, seconds: Math.round(hours * 3600), source: 'worklog' };
}

/** A status slice (estimate mode) of `hours` starting at `started`. */
export function st(started: string, hours: number): WorkSlice {
  sliceSeq += 1;
  return { id: `s${sliceSeq}`, started, seconds: Math.round(hours * 3600), source: 'status' };
}

const TYPE: Record<Kind, string> = { feature: 'Story', bug: 'Bug', incident: 'Incident', debt: 'Task', other: 'Task' };

export function fact(key: string, kind: Kind, p: Partial<IssueFact> = {}): IssueFact {
  const slices = p.slices ?? [];
  return {
    dataset: 'site',
    id: `id-${key}`,
    key,
    projectKey: key.split('-')[0] ?? 'X',
    summary: `${kind} ${key}`,
    url: `https://example.atlassian.net/browse/${key}`,
    kind,
    typeName: TYPE[kind],
    statusCategory: p.doneAt ? 'done' : 'indeterminate',
    areas: [],
    components: [],
    labels: [],
    createdAt: '2026-01-05T09:00:00.000Z',
    reopenedAt: [],
    hoursSource: slices.length && slices.every((s) => s.source === 'status') ? 'estimate' : 'logged',
    slices,
    linkedKeys: [],
    ...p,
  };
}

/** Sum of receipts in tenths of an hour equals the number, exactly. */
export function balanced(m: Measure): boolean {
  return m.receipts.reduce((t, r) => t + Math.round(r.contribution * 10), 0) === Math.round(m.hours * 10);
}
