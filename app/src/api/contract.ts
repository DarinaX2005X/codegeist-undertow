// Undertow API contract between the Custom UI frontends, the resolver `ui`, the actions (Rovo + MCP) and the selfcheck.
// PLAN > Shared contracts > UI API, Actions, Selfcheck. Pure types: frontends and backend both import this file.
import type {
  AreaResult,
  CasePlan,
  DatasetId,
  DebtNote,
  HoursSource,
  Job,
  Kind,
  MapResult,
  PeriodKey,
  Receipt,
  ReworkCase,
  Settings,
  Verdict,
} from '../engine/types';

export type { Job } from '../engine/types';

export type ErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_CONFIGURED'
  | 'NOT_SYNCED'
  | 'FORBIDDEN'
  | 'AREA_NOT_FOUND'
  | 'AMBIGUOUS_AREA'
  | 'NO_CASE_POSSIBLE'
  | 'RATE_LIMITED'
  | 'CONFLUENCE_NOT_CONNECTED'
  | 'VERSION_CONFLICT'
  | 'JOB_RUNNING'
  | 'INTERNAL';

export interface ApiError {
  code: ErrorCode;
  message: string;
  retryable: boolean;
  /** VERSION_CONFLICT carries the current settings; AMBIGUOUS_AREA the candidates. */
  current?: Settings;
  candidates?: string[];
}

export type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };

// ---------- UI API: invoke(name, payload) from static/* to the resolver `ui` ----------

export interface Overview {
  settings: Settings;
  isJiraAdmin: boolean;
  confluenceConnected: boolean;
  datasets: {
    sample: { source: 'bundled' | 'jira'; projectKey?: string };
    site: { configured: boolean; lastSyncAt?: string; job?: Job };
  };
}

export type MapView = MapResult & { stale: boolean; job?: Job };

export type AreaView = AreaResult & { similarCases: ReworkCase[]; debtNotes: DebtNote[] };

export interface DevItem {
  id: string;
  title: string;
  url?: string;
  status?: string;
  issueKey: string;
}

export interface DevActivity {
  available: boolean;
  reason?: string;
  pullRequests: DevItem[];
  deployments: DevItem[];
  teams: { id: string; name: string }[];
}

export interface ProjectInfo {
  key: string;
  name: string;
  issueCount?: number;
}

export interface SpaceInfo {
  id: string;
  key: string;
  name: string;
  canCreate: boolean;
}

export interface SeedState {
  job?: Job;
  projectKey?: string;
  counts: { issues: number; worklogs: number; links: number };
}

export interface IssueContextView {
  dataset: DatasetId;
  /** Without receipts (measures carry empty receipt lists). */
  area?: AreaResult;
  rank: number;
  similar: Receipt[];
  warn: boolean;
  /** From src/issue standing(): how the area compares with the others (optional; the panel works without). */
  areaCount?: number;
  typicalLeakShare?: number;
  typicalLeakHours?: number;
  period?: { key: PeriodKey; label: string };
  issueKind?: Kind;
}

/** What the chosen projects hold, so a person sees which issue types catch the work before choosing what counts as unplanned. */
export interface ScopePreview {
  /** Issues in the projects, whenever they were updated. */
  issues: number;
  /** Issues updated within the requested lookback: what a sync would read (capped at `cap`). */
  inLookback: number;
  /** ISO date of the most recently updated issue in the projects, with no lookback filter. */
  lastActivity?: string;
  /** ISO date of the oldest created issue in the projects, with no lookback filter. */
  firstActivity?: string;
  capped: boolean;
  cap: number;
  types: { name: string; count: number }[];
  labels: { name: string; count: number }[];
  components: { withComponent: number; withEpic: number; withAreaLabel?: number };
  withWorklogs: number;
  withStatusHistory?: number;
}

export type CaseOverrides = Partial<Pick<CasePlan, 'afterWindowWeeks' | 'targetShare'>> & {
  storyCosts?: Record<string, number>;
};

/** name -> [payload, data]. The resolver registers exactly these names. */
export interface UiApi {
  getOverview: [void, Overview];
  getMap: [{ dataset: DatasetId; period: PeriodKey }, MapView];
  getArea: [{ dataset: DatasetId; period: PeriodKey; areaId: string }, AreaView];
  getDevActivity: [{ dataset: DatasetId; areaId: string; period?: PeriodKey }, DevActivity];
  startSync: [{ dataset: DatasetId }, Job];
  getJob: [{ jobId: string }, Job];
  saveSettings: [{ patch: Partial<Omit<Settings, 'version'>>; expectedVersion: number }, Settings];
  listProjects: [void, ProjectInfo[]];
  listSpaces: [void, SpaceInfo[]];
  previewCase: [{ dataset: DatasetId; period: PeriodKey; areaId: string; overrides?: CaseOverrides }, CasePlan];
  /** With `caseId`: re-enqueue the case consumer for that existing case (a retry); no new row is created. */
  buildCase: [{ plan: CasePlan; epicProjectKey: string; spaceId?: string; caseId?: string; withPage?: boolean }, { caseId: string; job: Job }];
  previewScope: [{ projectKeys: string[]; lookbackDays: number }, ScopePreview];
  getCase: [{ caseId: string }, ReworkCase];
  listCases: [{ dataset: DatasetId }, ReworkCase[]];
  markReworkDone: [{ caseId: string; doneAt?: string }, ReworkCase];
  seedSample: [void, SeedState];
  getSeed: [void, SeedState];
  /** Rovo/MCP only stages a private draft. The author explicitly saves it here. */
  getNoteDraft: [{ token: string }, DebtNote];
  saveDebtNote: [{ token: string }, DebtNote];
  removeSample: [void, SeedState];
  getIssueContext: [{ issueKey: string }, IssueContextView];
}

export type UiApiName = keyof UiApi;
export type UiPayload<N extends UiApiName> = UiApi[N][0];
export type UiData<N extends UiApiName> = UiApi[N][1];

export const UI_API_NAMES: readonly UiApiName[] = [
  'getOverview',
  'getMap',
  'getArea',
  'getDevActivity',
  'startSync',
  'getJob',
  'saveSettings',
  'listProjects',
  'listSpaces',
  'previewCase',
  'buildCase',
  'previewScope',
  'getCase',
  'listCases',
  'markReworkDone',
  'seedSample',
  'getSeed',
  'getNoteDraft',
  'saveDebtNote',
  'removeSample',
  'getIssueContext',
] as const;

// ---------- Actions: Rovo agent and rovo:mcp share one handler per key ----------

export interface ActionResult<T> {
  ok: boolean;
  dataset: DatasetId;
  period?: MapResult['period'];
  hoursSource?: HoursSource;
  /** Deterministic sentence built by code, with the estimate label and "correlates with" wording. */
  summary: string;
  data?: T;
  /** Deep link to the global page at this area/period. */
  openInUndertow: string;
  error?: { code: ErrorCode; message: string; candidates?: string[] };
}

export type AreaRef = { id: string; name: string };

export interface ActionApi {
  get_area_cost: [
    { area: string; period?: string },
    {
      area: AreaRef;
      leak: AreaResult['leak'];
      unplanned: AreaResult['unplanned'];
      featureTax: AreaResult['featureTax'];
      allHours: number;
      leakShare: number;
      rank: number;
      topIssues: Receipt[];
    },
  ];
  list_hot_spots: [
    { period?: string; limit?: number },
    { areas: { area: AreaRef; leak: number; multiplier?: number; hoursSource: HoursSource }[] },
  ];
  explain_area: [
    { area: string; period?: string },
    {
      area: AreaRef;
      breakdown: AreaResult['unplanned'] & { featureExcess: number; invested: number };
      featureTax: AreaResult['featureTax'];
      weeklyTrend: AreaResult['weekly'];
      clusters: { key: string; hours: number; issues: Receipt[] }[];
      linkedCases: { caseId: string; state: ReworkCase['state']; verdict: Verdict; epicKey?: string; pageUrl?: string }[];
      debtNotes: DebtNote[];
    },
  ];
  find_similar_bugs: [{ issueKey?: string; text?: string }, { area?: AreaRef; similar: Receipt[] }];
  log_debt_note: [{ hours: number; note: string; area?: string; issueKey?: string }, DebtNote];
  build_case: [
    { area: string; period?: string; hourlyRate?: number },
    { state: 'preview'; plan: Pick<CasePlan, 'costHours' | 'savingsPerWeek' | 'paybackWeeks'> & { stories: string[] } },
  ];
  create_rework_epic: [
    { area: string; period?: string },
    { state: 'preview'; plan: Pick<CasePlan, 'costHours' | 'savingsPerWeek' | 'paybackWeeks'> & { stories: string[] } },
  ];
  check_payoff: [
    { area?: string; caseId?: string },
    { cases: { caseId: string; area: AreaRef; verdict: Verdict; epicKey?: string; pageUrl?: string }[] },
  ];
}

export type ActionKey = keyof ActionApi;
export type ActionInput<K extends ActionKey> = ActionApi[K][0];
export type ActionData<K extends ActionKey> = ActionApi[K][1];

export const ACTION_KEYS: readonly ActionKey[] = [
  'get_area_cost',
  'list_hot_spots',
  'explain_area',
  'find_similar_bugs',
  'log_debt_note',
  'build_case',
  'create_rework_epic',
  'check_payoff',
] as const;

/** Input bounds the action handlers enforce (PLAN > Actions). */
export const ACTION_LIMITS = {
  hotSpotsDefault: 5,
  hotSpotsMax: 20,
  debtHoursMin: 0.25,
  debtHoursMax: 40,
  debtNoteMaxChars: 500,
  noteDraftSeconds: 1800,
} as const;

// ---------- Selfcheck (web trigger, development only) ----------

export interface SelfcheckStep {
  name: string;
  pass: boolean;
  detail: string;
}

export interface SelfcheckResult {
  pass: boolean;
  steps: SelfcheckStep[];
}

export const SELFCHECK_HEADER = 'x-undertow-key';
