// Turns the compact sample file into the engine's input. Pure: no I/O, no clock, the anchor is passed in.
import type { DebtNote, IssueFact, ReworkCase, WorkSlice } from '../engine/types';
import type { SampleFile } from './format';

const DAY_MS = 86_400_000;

/** Monday 00:00 UTC of the week that contains `now` (an ISO string or a Date). */
export function anchorOf(now: string | Date): string {
  const t = typeof now === 'string' ? new Date(now) : now;
  const day = (t.getUTCDay() + 6) % 7; // Monday = 0
  const monday = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) - day * DAY_MS;
  return new Date(monday).toISOString();
}

function at(anchor: string, dayOffset: number): string {
  return new Date(Date.parse(anchor) + Math.round(dayOffset * DAY_MS)).toISOString();
}

function sliceAt(anchor: string, day: number, minute: number): string {
  return new Date(Date.parse(anchor) + day * DAY_MS + minute * 60_000).toISOString();
}

export function hostUrl(file: SampleFile, key: string): string {
  return `https://${file.product.cloudHost}/browse/${key}`;
}

export function buildFacts(file: SampleFile, anchor: string): IssueFact[] {
  const idByKey = new Map(file.issues.map((i) => [i.key, i.id]));
  return file.issues.map((issue) => {
    const slices: WorkSlice[] = issue.slices.map(([day, minute, seconds, person], n) => {
      const who = file.people[person];
      return {
        id: `${issue.id}-${issue.source === 'logged' ? 'w' : 's'}${n + 1}`,
        started: sliceAt(anchor, day, minute),
        seconds,
        source: issue.source === 'logged' ? 'worklog' : 'status',
        authorId: who?.id,
        authorName: who?.name,
      };
    });
    const fact: IssueFact = {
      dataset: 'sample',
      id: issue.id,
      key: issue.key,
      projectKey: issue.key.slice(0, issue.key.lastIndexOf('-')),
      summary: issue.summary,
      url: hostUrl(file, issue.key),
      kind: issue.kind,
      typeName: issue.type,
      statusCategory: issue.status === 'done' ? 'done' : issue.status === 'active' ? 'indeterminate' : 'new',
      areas: issue.areas.slice(),
      components: issue.components.slice(),
      labels: issue.labels.slice(),
      createdAt: at(anchor, issue.created),
      reopenedAt: issue.reopened.map((d) => at(anchor, d)),
      hoursSource: issue.source === 'logged' ? 'logged' : 'estimate',
      slices,
      linkedKeys: issue.links.slice(),
      seeded: false,
    };
    if (issue.epic) fact.epicKey = issue.epic;
    if (issue.parent) {
      const parentId = idByKey.get(issue.parent);
      if (parentId) fact.parentId = parentId;
    }
    if (issue.done !== undefined) fact.doneAt = at(anchor, issue.done);
    // An incident with no area of its own keeps `areas` empty: the engine inherits it from the issues it links to.
    return fact;
  });
}

/** Cases as they were stored when they were made. The verdict is a placeholder: the engine's `verdict()` fills it in. */
export function buildCases(file: SampleFile, anchor: string): ReworkCase[] {
  const personId = (n: number): string => file.people[n]?.id ?? 'unknown';
  return file.cases.map((c) => {
    const areaName = file.areas.find((a) => a.id === c.areaId)?.name ?? c.areaId;
    const weeks = c.baseline.map(([d, leak, all]) => ({ weekStart: at(anchor, d), leak, all }));
    const usable = weeks.filter((w) => w.all > 0);
    const beforeShare = usable.length ? usable.reduce((n, w) => n + w.leak / w.all, 0) / usable.length : 0;
    return {
      caseId: c.caseId,
      dataset: 'sample',
      areaId: c.areaId,
      areaName,
      createdAt: at(anchor, c.createdDay),
      createdBy: personId(c.createdBy),
      state: 'done',
      plan: c.plan,
      baseline: { weeks },
      epicKey: c.epicKey,
      storyKeys: c.storyKeys.slice(),
      verdict: {
        state: 'waiting',
        weeksAfter: 0,
        windowWeeks: c.plan.afterWindowWeeks,
        beforeShare,
        activityChanged: false,
        sentence: '',
      },
      version: 1,
    };
  });
}

export function buildDebtNotes(file: SampleFile, anchor: string): DebtNote[] {
  return file.debtNotes.map((n) => ({
    noteId: n.id,
    dataset: 'sample',
    areaId: n.areaId,
    issueKey: n.issueKey,
    hours: n.hours,
    note: n.note,
    authorId: file.people[n.author]?.id ?? 'unknown',
    createdAt: at(anchor, n.day),
    source: 'ui',
  }));
}
