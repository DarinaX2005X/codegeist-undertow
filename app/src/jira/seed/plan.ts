// The plan of writes for the sample project in the judge's Jira (PLAN > "The sample in the judge's own Jira"):
// pure, deterministic, no I/O. `buildSeedPlan` turns the bundled Quayside file into everything the seeder will send:
// one planned issue per epic and issue (with its description, its `undertow.seed` property, its worklogs and its
// status path), the issue links, and the in-progress intervals of the issues that have no worklogs.
//
// Decisions held here:
// - The summary is the sample's summary, untouched, so clusters and similar-bug matching read the same words as in the
//   bundled sample. The sample key (PAY-345) rides in the issue property `undertow.seed.sampleKey` and in the
//   description, never in the summary or the labels.
// - Worklogs keep their `started` and seconds. Jira stamps the judge as author (the seeder impersonates the person who
//   clicked); the original person's name goes into the worklog comment.
// - Estimate-mode issues (no worklogs) carry `intervals`: stretches in progress that the estimate rule turns back into
//   exactly the bundled slices. The rule splits one person's parallel issues, caps a day at 8 hours and skips weekends,
//   so the packing puts one person's slices of a day side by side from 09:00, spills what exceeds 8 hours into a
//   second "person" (`id~2`), and moves the one weekend slice to the Friday of its week.
import type { SampleFile, SampleIssue } from '../../sample';
import type { SampleEpic } from '../../sample/format';
import { SEED_PROPERTY, type SeedProperty } from '../types';

export { SEED_PROPERTY };

export const DEFAULT_PROJECT_KEY = 'TIDE';
export const SEED_LOOKBACK_DAYS = 400;
/** Jira refuses an issue property value over 32 KiB; stay well under. */
export const MAX_PROPERTY_BYTES = 30_000;
/** A property this big is not sent inside the bulk create (the request would grow past what is polite): it is put separately. */
export const INLINE_PROPERTY_BYTES = 3_000;

const DAY_MS = 86_400_000;
const HOUR_S = 3600;

export type TypeRole = 'epic' | 'story' | 'task' | 'bug' | 'subtask';
export type FinalStatus = 'todo' | 'active' | 'done';

export interface SeedPropertyValue extends SeedProperty {
  sampleId: string;
  /** The key the issue has in the bundled sample ("PAY-345"). */
  sampleKey: string;
  /** Original assignee, for a human reading the property. */
  assignee?: string;
}

export interface PlannedWorklog {
  /** Jira's `started`, "2026-03-02T10:15:00.000+0000". */
  started: string;
  seconds: number;
  /** Who logged it in the sample. */
  person: string;
}

export interface PlannedIssue {
  /** Row key in `seed_map`: the sample issue id, or the epic key for an epic. */
  sampleId: string;
  sampleKey: string;
  /** 0 epics, 1 issues, 2 sub-tasks: a level can only be created after the one above it. */
  level: 0 | 1 | 2;
  role: TypeRole;
  summary: string;
  components: string[];
  labels: string[];
  /** Parent in the sample: the epic (sample id = epic key) or the story a sub-task belongs to. */
  parent?: { kind: 'epic' | 'issue'; sampleId: string };
  description: unknown;
  /** The property as it goes into the bulk create: without intervals when they are big. */
  property: SeedPropertyValue;
  /** The whole property, when it differs from `property` (it carries `intervals` that were left out of the bulk create). */
  fullProperty?: SeedPropertyValue;
  worklogs: PlannedWorklog[];
  finalStatus: FinalStatus;
  /** Times it was reopened: Done, back to To Do, Done again. */
  reopens: number;
}

export interface PlannedLink {
  /** "fromSampleId>toSampleId", the `seed_map` row key. */
  id: string;
  from: string;
  to: string;
}

export interface SeedPlan {
  /** Epics first, then issues, then sub-tasks: the creation order. */
  issues: PlannedIssue[];
  links: PlannedLink[];
  /** Area components, in sample order. */
  components: { name: string; description: string }[];
  counts: { issues: number; epics: number; worklogs: number; links: number };
}

export interface PlanOptions {
  /** Monday 00:00 UTC every offset in the file counts from. */
  anchor: string;
  /** The reading user's time zone, minutes east of UTC: the estimate rule counts 09:00-17:00 in it. */
  utcOffsetMinutes: number;
}

export function roleOf(issue: SampleIssue): TypeRole {
  switch (issue.type) {
    case 'Story':
    case 'Improvement':
      return 'story';
    case 'Bug':
      return 'bug';
    case 'Sub-task':
      return 'subtask';
    default:
      // Task, Tech debt and Incident live as Tasks: their kind comes from labels (tech-debt, refactor, incident)
      return 'task';
  }
}

const at = (anchor: string, day: number): string => new Date(Date.parse(anchor) + Math.round(day * DAY_MS)).toISOString();
const jiraStamp = (iso: string): string => iso.replace('Z', '+0000');
const shortIso = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');

interface Interval {
  from: string;
  to: string;
  assigneeId: string;
}

/**
 * In-progress intervals for every estimate-mode issue: running the engine's `estimateSlices` over them gives back the
 * bundled slices second for second, at any site time zone from UTC-7 to UTC+9 (the working day then stays inside one
 * UTC day, which is what the weekly series counts by).
 */
export function packIntervals(file: SampleFile, anchor: string, utcOffsetMinutes: number): Map<string, Interval[]> {
  const offset = utcOffsetMinutes * 60_000;
  const anchorMs = Date.parse(anchor);
  interface Entry {
    issueId: string;
    idx: number;
    n: number;
    day: number;
    person: number;
    seconds: number;
  }
  const entries: Entry[] = [];
  file.issues.forEach((issue, idx) => {
    if (issue.source !== 'estimate') return;
    issue.slices.forEach(([day, , seconds, person], n) => {
      let d = Math.floor(day);
      const dow = ((d % 7) + 7) % 7; // the anchor is a Monday
      if (dow >= 5) d -= dow - 4; // the estimate rule does not count weekends: the slice moves to the Friday of its week
      // a slice longer than a working day (the bundled sample has one of 13.5 h) is cut into whole working days
      for (let left = seconds, part = 0; left > 0; part++) {
        const take = Math.min(left, 8 * HOUR_S);
        entries.push({ issueId: issue.id, idx, n: n * 10 + part, day: d, person, seconds: take });
        left -= take;
      }
    });
  });
  entries.sort((a, b) => a.day - b.day || a.person - b.person || a.idx - b.idx || a.n - b.n);

  const cursors = new Map<string, number[]>(); // "day|person" -> seconds used in each group of that person-day
  const out = new Map<string, Interval[]>();
  for (const e of entries) {
    const key = `${e.day}|${e.person}`;
    const groups = cursors.get(key) ?? [];
    cursors.set(key, groups);
    let g = groups.findIndex((used) => used + e.seconds <= 8 * HOUR_S);
    if (g < 0) {
      groups.push(0);
      g = groups.length - 1;
    }
    const used = groups[g] ?? 0;
    const personId = file.people[e.person]?.id ?? `p${e.person}`;
    const start = anchorMs + e.day * DAY_MS - offset + 9 * HOUR_S * 1000 + used * 1000;
    const list = out.get(e.issueId) ?? [];
    list.push({ from: shortIso(start), to: shortIso(start + e.seconds * 1000), assigneeId: g === 0 ? personId : `${personId}~${g + 1}` });
    out.set(e.issueId, list);
    groups[g] = used + e.seconds;
  }
  for (const list of out.values()) list.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return out;
}

const bytes = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8');

/** ADF paragraph list: what a person opening the issue in Jira reads about where it came from. */
function description(lines: string[]): unknown {
  return { type: 'doc', version: 1, content: lines.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) };
}

const day = (iso: string): string => iso.slice(0, 10);

function issueLines(file: SampleFile, issue: SampleIssue, anchor: string, who: string): string[] {
  const lines = [`Sample issue ${issue.key} of ${file.product.name}, put into this project by Undertow.`];
  const dates = [`created ${day(at(anchor, issue.created))}`];
  if (issue.done !== undefined) dates.push(`finished ${day(at(anchor, issue.done))}`);
  if (issue.reopened.length) dates.push(`reopened ${issue.reopened.map((d) => day(at(anchor, d))).join(', ')}`);
  lines.push(`In the sample: ${who ? `assignee ${who}, ` : ''}${dates.join(', ')}.`);
  lines.push('Jira cannot backdate an issue, so these dates are kept in the issue property undertow.seed, and Undertow reads them from there.');
  return lines;
}

function epicLines(file: SampleFile, epic: SampleEpic, anchor: string): string[] {
  const dates = [`created ${day(at(anchor, epic.createdDay))}`];
  if (epic.doneDay !== undefined) dates.push(`finished ${day(at(anchor, epic.doneDay))}`);
  return [
    `Sample epic ${epic.key} of ${file.product.name}, put into this project by Undertow.`,
    `In the sample: ${dates.join(', ')}.`,
    'Jira cannot backdate an issue, so these dates are kept in the issue property undertow.seed, and Undertow reads them from there.',
  ];
}

export function buildSeedPlan(file: SampleFile, opts: PlanOptions): SeedPlan {
  const { anchor } = opts;
  const intervals = packIntervals(file, anchor, opts.utcOffsetMinutes);
  const idByKey = new Map(file.issues.map((i) => [i.key, i.id]));
  const areaName = new Map(file.areas.map((a) => [a.id, a.component]));
  const epics: PlannedIssue[] = [];
  const plain: PlannedIssue[] = [];
  const subtasks: PlannedIssue[] = [];

  for (const epic of file.epics) {
    const property: SeedPropertyValue = {
      sampleId: epic.key,
      sampleKey: epic.key,
      createdAt: at(anchor, epic.createdDay),
      doneAt: epic.doneDay !== undefined ? at(anchor, epic.doneDay) : null,
      reopenedAt: [],
    };
    const component = areaName.get(epic.areaId);
    epics.push({
      sampleId: epic.key,
      sampleKey: epic.key,
      level: 0,
      role: 'epic',
      summary: epic.summary,
      components: component ? [component] : [],
      labels: [...epic.labels],
      description: description(epicLines(file, epic, anchor)),
      property,
      worklogs: [],
      finalStatus: epic.doneDay !== undefined ? 'done' : 'todo',
      reopens: 0,
    });
  }

  for (const issue of file.issues) {
    const who = file.people[issue.assignee]?.name ?? '';
    const base: SeedPropertyValue = {
      sampleId: issue.id,
      sampleKey: issue.key,
      createdAt: at(anchor, issue.created),
      doneAt: issue.done !== undefined ? at(anchor, issue.done) : null,
      reopenedAt: issue.reopened.map((d) => at(anchor, d)),
      ...(who ? { assignee: who } : {}),
    };
    let property = base;
    let fullProperty: SeedPropertyValue | undefined;
    const ivs = intervals.get(issue.id);
    if (ivs && ivs.length) {
      let full: SeedPropertyValue = { ...base, intervals: ivs };
      if (bytes(full) > MAX_PROPERTY_BYTES) {
        // very long histories: person ids shrink to p0, p1, ... (the numbers do not change, only the author name of a slice)
        const short = new Map(file.people.map((p, n) => [p.id, `p${n}`]));
        const shorten = (id: string): string => {
          const [head, tail] = id.split('~');
          return `${short.get(head ?? '') ?? head}${tail ? `~${tail}` : ''}`;
        };
        full = { ...base, intervals: ivs.map((i) => ({ ...i, assigneeId: shorten(i.assigneeId) })) };
      }
      if (bytes(full) > INLINE_PROPERTY_BYTES) fullProperty = full;
      else property = full;
    }
    const parentIsEpic = !!issue.epic && !issue.parent;
    const planned: PlannedIssue = {
      sampleId: issue.id,
      sampleKey: issue.key,
      level: issue.parent ? 2 : 1,
      role: roleOf(issue),
      summary: issue.summary,
      components: [...issue.components],
      labels: [...issue.labels],
      description: description(issueLines(file, issue, anchor, who)),
      property,
      ...(fullProperty ? { fullProperty } : {}),
      worklogs:
        issue.source === 'logged'
          ? issue.slices.map(([d, minute, seconds, person]) => ({
              started: jiraStamp(new Date(Date.parse(anchor) + d * DAY_MS + minute * 60_000).toISOString()),
              seconds,
              person: file.people[person]?.name ?? 'a teammate',
            }))
          : [],
      finalStatus: issue.status,
      reopens: issue.reopened.length,
    };
    if (issue.parent) {
      const pid = idByKey.get(issue.parent);
      if (pid) planned.parent = { kind: 'issue', sampleId: pid };
    } else if (parentIsEpic && issue.epic) {
      planned.parent = { kind: 'epic', sampleId: issue.epic };
    }
    (issue.parent ? subtasks : plain).push(planned);
  }

  // links: one per unordered pair; an incident is the "from" end, else the lower id
  const kindById = new Map(file.issues.map((i) => [i.id, i.kind]));
  const seen = new Set<string>();
  const links: PlannedLink[] = [];
  for (const issue of file.issues) {
    for (const other of issue.links) {
      const oid = idByKey.get(other);
      if (!oid) continue;
      const pair = [issue.id, oid].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      const a = issue.id;
      const b = oid;
      const fromFirst = kindById.get(a) === 'incident' || (kindById.get(b) !== 'incident' && a < b);
      const [from, to] = fromFirst ? [a, b] : [b, a];
      links.push({ id: `${from}>${to}`, from, to });
    }
  }
  links.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

  const issues = [...epics, ...plain, ...subtasks];
  return {
    issues,
    links,
    components: file.areas.map((a) => ({ name: a.component, description: `${a.name} area of ${file.product.name} (sample)` })),
    counts: {
      issues: issues.length,
      epics: epics.length,
      worklogs: issues.reduce((n, i) => n + i.worklogs.length, 0),
      links: links.length,
    },
  };
}

/** The status path of an issue as category steps from To Do: (Done, back to To Do) per reopen, then where it ends. */
export function statusPath(issue: Pick<PlannedIssue, 'finalStatus' | 'reopens'>): ('indeterminate' | 'done' | 'new')[] {
  const path: ('indeterminate' | 'done' | 'new')[] = [];
  for (let i = 0; i < issue.reopens; i++) path.push('done', 'new');
  if (issue.finalStatus === 'done') path.push('done');
  else if (issue.finalStatus === 'active') path.push('indeterminate');
  return path;
}
