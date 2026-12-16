// Undertow engine and data types. The contract every builder imports (PLAN > Shared contracts > Engine data).
// Pure types: no Forge imports. Hours are numbers in hours (one decimal in output); dates are ISO 8601 UTC strings.

export type DatasetId = 'sample' | 'site';
export type Kind = 'feature' | 'bug' | 'incident' | 'debt' | 'other';
export type HoursSource = 'logged' | 'estimate' | 'mixed';
export type PeriodKey =
  | 'last-30d'
  | 'last-90d'
  | 'last-180d'
  | `q:${number}-Q${1 | 2 | 3 | 4}`
  | `custom:${string}_${string}`;

export interface WorkSlice {
  id: string;
  started: string;
  seconds: number;
  source: 'worklog' | 'status';
  authorId?: string;
  authorName?: string;
}

export interface IssueFact {
  dataset: DatasetId;
  id: string;
  key: string;
  projectKey: string;
  summary: string;
  url: string;
  kind: Kind;
  typeName: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  /** Area ids after attribution, filled by the engine's withAreas() for storage; empty means "No area".
   *  computeMap does not read it: it attributes from components, epicKey, labels and linkedKeys under settings. */
  areas: string[];
  epicKey?: string;
  parentId?: string;
  components: string[];
  labels: string[];
  createdAt: string;
  doneAt?: string;
  reopenedAt: string[];
  points?: number;
  hoursSource: 'logged' | 'estimate';
  slices: WorkSlice[];
  /** Issue links, used for incident attribution. */
  linkedKeys: string[];
  /** Dates come from the undertow.seed property (TIDE sample project). */
  seeded?: boolean;
}

export interface Area {
  id: string;
  name: string;
  source: 'component' | 'epic' | 'label' | 'none';
}

export interface Receipt {
  issueKey: string;
  summary: string;
  kind: Kind;
  hours: number;
  weight: number;
  contribution: number;
  hoursSource: 'logged' | 'estimate';
  reason: string;
}

/** Invariant: sum(receipts.contribution) === hours. */
export interface Measure {
  hours: number;
  hoursSource: HoursSource;
  loggedShare: number;
  receipts: Receipt[];
}

export interface FeatureTax {
  status: 'clear' | 'unclear' | 'too_few';
  n: number;
  multiplier?: number;
  /** 80% bootstrap interval. */
  low?: number;
  high?: number;
  medianHours?: number;
  medianHoursRest?: number;
  perPoint: boolean;
  /** Zero unless status === 'clear'. */
  excess: Measure;
}

export interface WeeklyPoint {
  weekStart: string;
  leak: number;
  unplanned: number;
  all: number;
  featuresDone: number;
}

export interface AreaResult {
  area: Area;
  /** unplanned + feature excess */
  leak: Measure;
  unplanned: { bugs: Measure; incidents: Measure; reopened: Measure; total: Measure };
  featureTax: FeatureTax;
  /** Debt work: shown as already invested, never as a leak. */
  invested: Measure;
  allHours: number;
  leakShare: number;
  issueCount: number;
  weekly: WeeklyPoint[];
  /** Only with settings.hourlyRate. */
  money?: number;
}

export interface PeriodInfo {
  key: PeriodKey;
  from: string;
  to: string;
  label: string;
}

export interface MapResult {
  dataset: DatasetId;
  period: PeriodInfo;
  computedAt: string;
  syncVersion: number;
  configHash: string;
  /** Sorted by leak desc; includes "No area" when non-empty. */
  areas: AreaResult[];
  totals: { leak: number; allHours: number; hoursSource: HoursSource; issues: number };
  /** e.g. "analysed the 5,000 most recently updated issues" */
  notes: string[];
}

export interface Range {
  mid: number;
  low: number;
  high: number;
}

export interface CaseStory {
  title: string;
  clusterKey: string;
  costHours: number;
  costReason: string;
  receipts: Receipt[];
}

export interface CasePlan {
  dataset: DatasetId;
  areaId: string;
  periodKey: PeriodKey;
  stories: CaseStory[];
  costHours: number;
  savingsPerWeek: Range;
  /** null = no case: the area is typical. */
  paybackWeeks: Range | null;
  targetShare: number;
  currentShare: number;
  afterWindowWeeks: number;
  money?: { rate: number; currency: string };
}

export type VerdictState = 'waiting' | 'measuring' | 'paid_off' | 'not_clear' | 'no_improvement';

export interface Verdict {
  state: VerdictState;
  weeksAfter: number;
  windowWeeks: number;
  pValue?: number;
  beforeShare: number;
  afterShare?: number;
  changePct?: number;
  activityChanged: boolean;
  realisedSavingsHours?: number;
  actualCostHours?: number;
  paybackProgress?: number;
  sentence: string;
}

export type CaseState =
  | 'draft'
  | 'epic_created'
  | 'stories_created'
  | 'links_created'
  | 'page_created'
  | 'epic_updated'
  | 'done'
  | 'failed';

export interface ReworkCase {
  caseId: string;
  dataset: DatasetId;
  areaId: string;
  areaName: string;
  createdAt: string;
  createdBy: string;
  state: CaseState;
  plan: CasePlan;
  baseline: { weeks: { weekStart: string; leak: number; all: number }[] };
  epicKey?: string;
  storyKeys: string[];
  pageId?: string;
  pageUrl?: string;
  pageError?: string;
  /** Start of the after-window: the epic's doneAt (set by sync) or the date given to markReworkDone. */
  reworkDoneAt?: string;
  /** Hours logged on the epic and its stories, refreshed by sync. */
  actualCostHours?: number;
  /** Why the build stopped when state is 'failed' (readable, no internals). */
  buildError?: string;
  /** The step a retry resumes from after a failure. */
  resumeFrom?: CaseState;
  /** Explicitly approved in the case builder: epic and stories only, no Confluence page. */
  epicOnly?: boolean;
  verdict: Verdict;
  version: number;
}

export interface DebtNote {
  noteId: string;
  dataset: DatasetId;
  areaId?: string;
  issueKey?: string;
  hours: number;
  note: string;
  authorId: string;
  createdAt: string;
  source: 'mcp' | 'rovo' | 'ui';
}

export interface Settings {
  version: number;
  ownerAccountId?: string;
  projectKeys: string[];
  lookbackDays: number;
  areaSource: 'auto' | 'component' | 'epic' | 'label';
  labelPrefix?: string;
  areaLabels?: string[];
  kindMap: Record<Kind, { types: string[]; labels: string[] }>;
  hourlyRate?: number;
  currency?: string;
  defaultPeriod: PeriodKey;
  afterWindowWeeks: number;
  confluenceSpaceId?: string;
  epicProjectKey?: string;
  sampleProjectKey?: string;
}

export interface Job {
  jobId: string;
  kind: 'sync' | 'seed' | 'case' | 'compute';
  dataset: DatasetId;
  state: 'queued' | 'running' | 'waiting_rate_limit' | 'done' | 'failed';
  processed: number;
  total?: number;
  resumeAt?: string;
  error?: { code: string; message: string };
  startedAt: string;
  heartbeatAt: string;
}

/** Engine entry points (implemented in app/src/engine/index.ts), all pure; `now` is always passed in. */
export interface EngineApi {
  attributeAreas(fact: IssueFact, settings: Settings): { areaId: string; weight: number }[];
  computeMap(facts: IssueFact[], settings: Settings, periodKey: PeriodKey, now: string): MapResult;
  planCase(map: MapResult, facts: IssueFact[], areaId: string, settings: Settings, overrides?: Partial<Pick<CasePlan, 'afterWindowWeeks' | 'targetShare'>> & { storyCosts?: Record<string, number> }): CasePlan;
  verdict(caseRow: ReworkCase, weekly: WeeklyPoint[], now: string): Verdict;
  /** Attributes areas itself (same rules as computeMap); excludeKey drops the query issue. */
  similarIssues(text: string, facts: IssueFact[], areaId: string, k?: number, opts?: { settings?: Settings; excludeKey?: string }): Receipt[];
  periodRange(key: PeriodKey, now: string): PeriodInfo;
}
