import type { CasePlan } from '../engine/types';

// The shape of tidepool.json, the bundled sample product ("Quayside").
// Every date is an offset in days from the anchor (the Monday of the current week, 00:00 UTC), so the sample always looks current.
// The engine never reads this shape: build.ts turns it into IssueFact[] and ReworkCase[].

export interface SamplePerson {
  id: string;
  name: string;
  role: string;
  team: string;
}

export interface SampleArea {
  id: string;
  name: string;
  /** Jira component name. */
  component: string;
  /** Issue key prefix of the area's project in the bundled sample. */
  prefix: string;
}

export interface SampleEpic {
  key: string;
  summary: string;
  areaId: string;
  labels: string[];
  createdDay: number;
  doneDay?: number;
}

/** [dayOffset, minuteOfDay (UTC), seconds, personIndex] */
export type SampleSlice = [number, number, number, number];

export interface SampleIssue {
  /** Stable id, also the sample id the seeder maps to the Jira key it creates. */
  id: string;
  key: string;
  summary: string;
  kind: 'feature' | 'bug' | 'incident' | 'debt' | 'other';
  type: string;
  /** done = resolved, active = in progress, todo = not started. */
  status: 'done' | 'active' | 'todo';
  areas: string[];
  /** Component names; an incident with none gets its area from the issues it links to. */
  components: string[];
  labels: string[];
  epic?: string;
  /** Key of the parent for a sub-task. */
  parent?: string;
  created: number;
  done?: number;
  reopened: number[];
  /** logged = worklogs, estimate = no worklogs, hours come from time in progress. */
  source: 'logged' | 'estimate';
  slices: SampleSlice[];
  links: string[];
  assignee: number;
}

/** A rework case as Undertow made it on the day: the plan is what the engine proposed, the baseline the weeks it froze. */
export interface SampleCase {
  caseId: string;
  areaId: string;
  createdDay: number;
  createdBy: number;
  epicKey: string;
  storyKeys: string[];
  plan: CasePlan;
  /** [weekStartDay, leakHours, allHours] */
  baseline: [number, number, number][];
  pageTitle: string;
}

export interface SampleDebtNote {
  id: string;
  areaId: string;
  issueKey?: string;
  hours: number;
  note: string;
  author: number;
  day: number;
}

export interface SampleFile {
  format: 1;
  seed: string;
  product: { name: string; tagline: string; projectKey: string; cloudHost: string };
  people: SamplePerson[];
  areas: SampleArea[];
  epics: SampleEpic[];
  issues: SampleIssue[];
  cases: SampleCase[];
  debtNotes: SampleDebtNote[];
}
