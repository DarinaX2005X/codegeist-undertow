// Jira issue JSON -> IssueFact (PLAN > Normalized input). Pure: the sync feeds it the search result, the complete
// worklog list and, where needed, the status history. The engine never sees Jira JSON.
import type { DatasetId, IssueFact, WorkSlice } from '../engine/types';
import { type HistoryInterval, type History, toCat, toIsoUtc } from './history';
import { classifyKind, type KindMap } from './kinds';
import { SEED_PROPERTY, type JiraIssue, type JiraWorklog, type SeedProperty } from './types';

export interface NormalizeContext {
  dataset: DatasetId;
  /** "https://acme.atlassian.net", no trailing slash; issue urls are `${siteUrl}/browse/KEY`. */
  siteUrl: string;
  kindMap: KindMap;
  /** Projects whose Tasks count as features because they have no Story-like type. */
  taskIsFeatureProjects: ReadonlySet<string>;
  /** Custom field ids found through /rest/api/3/field. */
  storyPointsField?: string;
  epicLinkField?: string;
}

export interface NormalizedIssue {
  fact: IssueFact;
  /** In-progress stretches for the estimate rule; empty when the issue has worklogs. */
  intervals: HistoryInterval[];
  /** Whether the issue's own data says it needs no status history (worklogs and a resolution date, or a seed property). */
  needsHistory: boolean;
}

function isEpicType(t: { name?: string; hierarchyLevel?: number } | undefined): boolean {
  return !!t && ((t.name ?? '').trim().toLowerCase() === 'epic' || t.hierarchyLevel === 1);
}

function seedOf(issue: JiraIssue): SeedProperty | undefined {
  const p = issue.properties?.[SEED_PROPERTY];
  return p && typeof p === 'object' && !Array.isArray(p) ? (p as SeedProperty) : undefined;
}

function sliceOf(w: JiraWorklog): WorkSlice | undefined {
  const seconds = Math.round(w.timeSpentSeconds ?? 0);
  if (!(seconds > 0) || !w.started) return undefined;
  return {
    id: `wl:${w.id}`,
    started: toIsoUtc(w.started),
    seconds,
    source: 'worklog',
    ...(w.author?.accountId ? { authorId: w.author.accountId } : {}),
    ...(w.author?.displayName ? { authorName: w.author.displayName } : {}),
  };
}

/** True when a plain read of the search result cannot tell the issue's done date or reopens: history must be fetched. */
export function needsStatusHistory(issue: JiraIssue, hasWorklogs: boolean): boolean {
  if (seedOf(issue)) return false;
  const cat = toCat(issue.fields.status?.statusCategory?.key) ?? 'new';
  if (!hasWorklogs && cat !== 'new') return true; // estimate mode needs the in-progress stretches
  if (cat === 'done' && !issue.fields.resolutiondate) return true; // no resolution date: last transition into done
  return false;
}

export function issueToFact(issue: JiraIssue, worklogs: readonly JiraWorklog[], ctx: NormalizeContext, history?: History): NormalizedIssue {
  const f = issue.fields;
  const key = issue.key;
  const projectKey = f.project?.key ?? key.slice(0, key.lastIndexOf('-'));
  const typeName = f.issuetype?.name ?? 'Task';
  const labels = [...(f.labels ?? [])];
  const components = (f.components ?? []).map((c) => (c.name ?? '').trim()).filter(Boolean);
  const statusCategory = toCat(f.status?.statusCategory?.key) ?? 'new';
  const seed = seedOf(issue);

  const slicesById = new Map<string, WorkSlice>();
  for (const w of worklogs) {
    const s = sliceOf(w);
    if (s) slicesById.set(s.id, s);
  }
  const slices = [...slicesById.values()].sort((a, b) => (a.started < b.started ? -1 : a.started > b.started ? 1 : a.id < b.id ? -1 : 1));
  const hasWorklogs = slices.length > 0;

  // epic: the parent when it is an epic (company- and team-managed), else the classic Epic Link field
  let epicKey: string | undefined;
  let parentId: string | undefined;
  const parent = f.parent;
  if (parent?.key && isEpicType(parent.fields?.issuetype)) epicKey = parent.key;
  else if (parent?.id && f.issuetype?.subtask) parentId = parent.id;
  if (!epicKey && ctx.epicLinkField) {
    const v = f[ctx.epicLinkField as `customfield_${string}`];
    if (typeof v === 'string' && v) epicKey = v;
  }

  let points: number | undefined;
  if (ctx.storyPointsField) {
    const v = f[ctx.storyPointsField as `customfield_${string}`];
    if (typeof v === 'number' && v > 0) points = v;
  }

  const links = new Set<string>();
  for (const l of f.issuelinks ?? []) {
    if (l.inwardIssue?.key) links.add(l.inwardIssue.key);
    if (l.outwardIssue?.key) links.add(l.outwardIssue.key);
  }
  links.delete(key);

  // dates: a seeded (TIDE) issue carries its true dates in the undertow.seed property, because Jira refuses to backdate them
  const createdAt = seed?.createdAt ? toIsoUtc(seed.createdAt) : f.created ? toIsoUtc(f.created) : new Date(0).toISOString();
  let doneAt: string | undefined;
  let reopenedAt: string[];
  if (seed) {
    doneAt = seed.doneAt ? toIsoUtc(seed.doneAt) : undefined;
    reopenedAt = (seed.reopenedAt ?? []).map(toIsoUtc).sort();
  } else {
    if (statusCategory === 'done') doneAt = f.resolutiondate ? toIsoUtc(f.resolutiondate) : history?.lastDoneAt;
    reopenedAt = history ? history.reopenedAt : [];
  }

  let intervals: HistoryInterval[] = [];
  if (!hasWorklogs) {
    if (seed?.intervals) intervals = seed.intervals.map((i) => ({ from: toIsoUtc(i.from), to: i.to ? toIsoUtc(i.to) : null, ...(i.assigneeId ? { assigneeId: i.assigneeId } : {}) }));
    else if (history) intervals = history.intervals;
  }

  const fact: IssueFact = {
    dataset: ctx.dataset,
    id: issue.id,
    key,
    projectKey,
    summary: (f.summary ?? key).slice(0, 500),
    url: `${ctx.siteUrl.replace(/\/+$/, '')}/browse/${key}`,
    kind: classifyKind({ typeName, labels, taskIsFeature: ctx.taskIsFeatureProjects.has(projectKey) }, ctx.kindMap),
    typeName,
    statusCategory,
    areas: [],
    ...(epicKey ? { epicKey } : {}),
    ...(parentId ? { parentId } : {}),
    components,
    labels,
    createdAt,
    ...(doneAt ? { doneAt } : {}),
    reopenedAt,
    ...(points !== undefined ? { points } : {}),
    hoursSource: hasWorklogs ? 'logged' : 'estimate',
    slices,
    linkedKeys: [...links].sort(),
    ...(seed ? { seeded: true } : {}),
  };
  return { fact, intervals, needsHistory: needsStatusHistory(issue, hasWorklogs) };
}
