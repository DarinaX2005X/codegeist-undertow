import { EXAMPLE_AS_OF } from '../../../../src/sample/clock';
// Dev only (imported by api/dev.ts, never in the production build): the case, settings and first-run calls on localhost,
// answered by the real engine on the bundled sample. Building a case, seeding the sample and reading a job advance with
// the clock, step by step, so every state can be watched. Force a state with these address parameters:
//   ?build=ok | page-fails | page-403 | epic-fails   how the next case build ends (default ok)
//   ?confluence=off                                  Confluence not connected to Undertow
//   ?admin=no                                        the viewer is not a Jira admin (cannot seed the sample)
//   ?seed=none | running | done                      the sample in Jira: not there (default), being created, created
//   ?cases=all                                       the case list also holds a case in every other verdict state
//   ?conflict=1                                      the first settings save meets a newer version
//   ?plat=1                                          the site has Atlassian's seeded project PLAT
//   ?scope=off                                       previewScope does not answer (counts column absent)
import type { ApiResponse, MapView, Overview, ProjectInfo, ScopePreview, SeedState, SpaceInfo, UiApiName, UiPayload } from '@contract';
import { planCase, verdict, verdictFor } from '../../../../src/engine';
import type { DatasetId, IssueFact, Job, PeriodKey, ReworkCase, Settings } from '../../../../src/engine';
import { anchorOf, loadSampleCases } from '../../../../src/sample';

export interface HarnessCtx {
  sampleFacts: IssueFact[];
  siteFacts: IssueFact[];
  settings: Settings;
  now: string;
  mapOf: (dataset: DatasetId, period: PeriodKey) => ApiResponse<MapView>;
}

const param = (k: string) => new URLSearchParams(window.location.search).get(k);
const ok = <T>(data: T): ApiResponse<T> => ({ ok: true, data });
const fail = (code: Parameters<typeof failT>[0], message: string, extra: Record<string, unknown> = {}): ApiResponse<never> => failT(code, message, extra);
function failT(code: Extract<ApiResponse<unknown>, { ok: false }>['error']['code'], message: string, extra: Record<string, unknown>): ApiResponse<never> {
  return { ok: false, error: { code, message, retryable: false, ...extra } };
}
const iso = (ms: number) => new Date(ms).toISOString();
const STEP_MS = 1600;

/* ---------- settings, saved in memory for the session ---------- */
let saved: Settings | null = null;
let conflictShown = false;
function currentSettings(ctx: HarnessCtx): Settings {
  return saved ?? { ...ctx.settings, projectKeys: [] };
}

/* ---------- the sample in Jira ---------- */
const SEED_TOTAL = { issues: 467, worklogs: 1761, links: 35 };
let seedStarted: number | null = param('seed') === 'running' ? Date.now() - 4000 : param('seed') === 'done' ? Date.now() - 600_000 : null;
const SEED_MS = 14_000;
function seedProgress(): { state: 'none' | 'running' | 'done'; frac: number } {
  if (seedStarted === null) return { state: 'none', frac: 0 };
  const f = Math.min(1, (Date.now() - seedStarted) / SEED_MS);
  return { state: f >= 1 ? 'done' : 'running', frac: f };
}
function seedState(): SeedState {
  const p = seedProgress();
  if (p.state === 'none') return { counts: { issues: 0, worklogs: 0, links: 0 } };
  const job: Job = {
    jobId: 'dev-seed-1',
    kind: 'seed',
    dataset: 'sample',
    state: p.state === 'done' ? 'done' : 'running',
    processed: Math.round(SEED_TOTAL.issues * p.frac),
    total: SEED_TOTAL.issues,
    startedAt: iso(seedStarted!),
    heartbeatAt: iso(Date.now()),
  };
  return {
    job,
    projectKey: 'TIDE',
    counts: { issues: job.processed, worklogs: Math.round(SEED_TOTAL.worklogs * p.frac), links: Math.round(SEED_TOTAL.links * p.frac) },
  };
}

export function patchOverview(o: Overview): Overview {
  const seeded = seedProgress().state === 'done';
  const settings = saved ? { ...saved } : o.settings;
  return {
    ...o,
    settings,
    isJiraAdmin: param('admin') !== 'no',
    confluenceConnected: param('confluence') !== 'off',
    datasets: {
      ...o.datasets,
      sample: seeded ? { source: 'jira', projectKey: 'TIDE' } : seedProgress().state === 'running' ? { source: 'bundled', projectKey: 'TIDE' } : { source: 'bundled' },
      site: saved && saved.projectKeys.length && !o.datasets.site.configured ? { ...o.datasets.site, configured: true } : o.datasets.site,
    },
  };
}

/* ---------- cases ---------- */
interface Built {
  row: ReworkCase;
  started: number;
  mode: 'ok' | 'page-fails' | 'page-403' | 'epic-fails';
  space?: string;
  retriedPage?: number;
  project: string;
  epicNum: number;
}
const built = new Map<string, Built>();
let nextKey = 512;

const ORDER: ReworkCase['state'][] = ['draft', 'epic_created', 'stories_created', 'links_created', 'page_created', 'epic_updated', 'done'];

function advance(b: Built, now: string): ReworkCase {
  const r = b.row;
  if (r.reworkDoneAt) return r;
  const t = Date.now() - b.started;
  let i = Math.min(ORDER.length - 1, Math.floor(t / STEP_MS));
  const project = b.project;
  const out: ReworkCase = { ...r, storyKeys: [] };
  delete out.epicKey;
  delete out.pageError;
  delete out.pageUrl;
  delete out.pageId;
  if (b.mode === 'epic-fails' && i >= 1) return { ...out, state: 'failed', epicKey: undefined, storyKeys: [] };
  const pageFails = (b.mode === 'page-fails' || b.mode === 'page-403') && !b.retriedPage;
  if (pageFails && i >= 4) i = 6;
  if (b.retriedPage) {
    // a retry redoes only the page step
    const since = Date.now() - b.retriedPage;
    i = since < STEP_MS ? 3 : since < 2 * STEP_MS ? 4 : 6;
  }
  out.state = ORDER[i]!;
  if (i >= 1) out.epicKey = `${project}-${b.epicNum}`;
  if (i >= 2) out.storyKeys = r.plan.stories.map((_, k) => `${project}-${b.epicNum + k + 1}`);
  if (pageFails && i === 6) {
    out.pageError =
      b.mode === 'page-403'
        ? `Confluence refused to create the page: you cannot add pages in the space ${b.space ?? 'ENG'}. Choose another space or ask a space admin.`
        : 'Confluence page not created: Confluence is not connected to Undertow on this site. Connect Confluence to Undertow, or choose another space.';
  } else if (i >= 4 && !r.epicOnly) {
    out.pageId = '98311';
    out.pageUrl = `https://example.atlassian.net/wiki/spaces/${b.space ?? 'ENG'}/pages/98311`;
  }
  out.verdict = verdict(out, [], now);
  return out;
}

function sampleCases(ctx: HarnessCtx): ReworkCase[] {
  const anchor = anchorOf(EXAMPLE_AS_OF);
  const rows = loadSampleCases(anchor).map((c) => ({ ...c, verdict: verdictFor(c, ctx.sampleFacts, ctx.settings, EXAMPLE_AS_OF) }));
  if (param('cases') !== 'all') return rows;
  const base = rows[0]!;
  const week = 7 * 86_400_000;
  const extra = (id: string, change: Partial<ReworkCase>, scale?: { leak?: number; all?: number }): ReworkCase => {
    const row: ReworkCase & { reworkDoneAt?: string; actualCostHours?: number } = {
      ...base,
      ...change,
      caseId: id,
      baseline: { weeks: base.baseline.weeks.map((w) => ({ ...w, leak: w.leak * (scale?.leak ?? 1), all: w.all * (scale?.all ?? 1) })) },
    };
    return { ...row, verdict: verdictFor(row, ctx.sampleFacts, ctx.settings, EXAMPLE_AS_OF) };
  };
  const nowMs = Date.parse(EXAMPLE_AS_OF);
  return [
    extra('dev-case-waiting', { createdAt: iso(nowMs - 2 * 86_400_000), reworkDoneAt: undefined, actualCostHours: undefined, epicKey: 'CHK-951', storyKeys: ['CHK-952', 'CHK-953', 'CHK-954'] }),
    extra('dev-case-measuring', { createdAt: iso(nowMs - 6 * week), reworkDoneAt: iso(nowMs - 3 * week), epicKey: 'CHK-931', storyKeys: ['CHK-932', 'CHK-933'] }),
    extra('dev-case-noimp', { createdAt: iso(nowMs - 20 * week), epicKey: 'CHK-702', storyKeys: ['CHK-703', 'CHK-704'] }, { leak: 0.25 }),
    extra('dev-case-activity', { createdAt: iso(nowMs - 19 * week), epicKey: 'CHK-760', storyKeys: ['CHK-761'] }, { all: 2.6, leak: 2.6 }),
    ...rows,
  ];
}

function allCases(ctx: HarnessCtx): ReworkCase[] {
  const mine = [...built.values()].map((b) => advance(b, ctx.now));
  return [...mine.reverse(), ...sampleCases(ctx)];
}

function buildCase(ctx: HarnessCtx, p: UiPayload<'buildCase'>): ApiResponse<unknown> {
  const sample = p.plan.dataset === 'sample';
  if (sample && seedProgress().state !== 'done') return fail('INVALID_INPUT', 'A case is a real epic and a real page. Put the sample into your Jira first, then build the case there.');
  if (p.caseId) {
    const b = built.get(p.caseId);
    if (!b) return fail('INVALID_INPUT', 'That case does not exist, or it was removed.');
    if (b.mode === 'epic-fails') b.started = Date.now();
    else b.retriedPage = Date.now();
    if (p.withPage) b.row.epicOnly = false;
    b.mode = 'ok';
    if (p.spaceId) b.space = spaceKey(p.spaceId);
    return ok({ caseId: p.caseId, job: job(p.caseId, 'running') });
  }
  const map = ctx.mapOf(p.plan.dataset, p.plan.periodKey);
  if (!map.ok) return map;
  const facts = sample ? ctx.sampleFacts : ctx.siteFacts;
  const storyCosts = Object.fromEntries(p.plan.stories.map((s) => [s.clusterKey, s.costHours]));
  const plan = planCase(map.data, facts, p.plan.areaId, currentSettings(ctx), { afterWindowWeeks: p.plan.afterWindowWeeks, storyCosts });
  if (!plan.paybackWeeks) return fail('NO_CASE_POSSIBLE', 'This area leaks no more than a typical area, so there is no case to build.');
  const area = map.data.areas.find((a) => a.area.id === p.plan.areaId)!;
  const caseId = `dev-case-${built.size + 1}`;
  const project = sample ? 'TIDE' : p.epicProjectKey;
  const mode = (param('build') as Built['mode']) || 'ok';
  const row: ReworkCase = {
    caseId,
    dataset: p.plan.dataset,
    areaId: area.area.id,
    areaName: area.area.name,
    createdAt: ctx.now,
    createdBy: 'dev-user',
    epicOnly: p.withPage === false,
    state: 'draft',
    plan,
    baseline: { weeks: area.weekly.map((w) => ({ weekStart: w.weekStart, leak: w.leak, all: w.all })) },
    storyKeys: [],
    verdict: { state: 'waiting', weeksAfter: 0, windowWeeks: plan.afterWindowWeeks, beforeShare: area.leakShare, activityChanged: false, sentence: '' },
    version: 1,
  };
  built.set(caseId, { row, project, epicNum: nextKey, started: Date.now(), mode: p.withPage !== false && (param('confluence') === 'off' || !p.spaceId) ? 'page-fails' : mode, space: p.spaceId ? spaceKey(p.spaceId) : undefined });
  nextKey += 10;
  return ok({ caseId, job: job(caseId, 'running') });
}

function job(id: string, state: Job['state'], error?: string): Job {
  return {
    jobId: `dev-case-job:${id}`,
    kind: 'case',
    dataset: 'sample',
    state,
    processed: 0,
    startedAt: iso(Date.now()),
    heartbeatAt: iso(Date.now()),
    ...(error ? { error: { code: 'FORBIDDEN', message: error } } : {}),
  };
}

function caseJob(ctx: HarnessCtx, id: string): Job {
  const b = built.get(id);
  if (!b) return job(id, 'done');
  const r = advance(b, ctx.now);
  if (r.state === 'failed') return job(id, 'failed', 'Jira did not let Undertow create the epic: you need the "Create issues" permission in TIDE.');
  return job(id, r.state === 'done' ? 'done' : 'running');
}

/* ---------- projects, spaces, scope ---------- */
const SPACES: SpaceInfo[] = [
  { id: '65537', key: 'ENG', name: 'Engineering', canCreate: true },
  { id: '65540', key: 'PM', name: 'Product management', canCreate: true },
  { id: '65551', key: '~darina', name: 'Personal space', canCreate: true },
];
const spaceKey = (id: string) => SPACES.find((s) => s.id === id)?.key ?? id;

const PROJECT_NAMES: Record<string, string> = {
  PAY: 'Payments', CHK: 'Checkout', SRCH: 'Search', NTF: 'Notifications', AUTH: 'Accounts and sign-in', ONB: 'Onboarding', MOB: 'Mobile app', RPT: 'Reporting', ADM: 'Admin', OPS: 'Operations',
};

function projects(ctx: HarnessCtx): ProjectInfo[] {
  const counts = new Map<string, number>();
  for (const f of ctx.siteFacts) counts.set(f.projectKey, (counts.get(f.projectKey) ?? 0) + 1);
  const list: ProjectInfo[] = [...counts.entries()].map(([key, n]) => ({ key, name: PROJECT_NAMES[key] ?? key, issueCount: n }));
  if (seedProgress().state === 'done') list.push({ key: 'TIDE', name: 'Quayside sample (Undertow)', issueCount: SEED_TOTAL.issues });
  if (param('plat') === '1') list.push({ key: 'PLAT', name: 'Platform' });
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

function scope(ctx: HarnessCtx, p: UiPayload<'previewScope'>): ApiResponse<ScopePreview> {
  if (param('scope') === 'off') return fail('INTERNAL', 'Counting issues did not answer.');
  const keys = new Set(p.projectKeys);
  const from = Date.parse(ctx.now) - p.lookbackDays * 86_400_000;
  const inScope = ctx.siteFacts.filter((f) => keys.has(f.projectKey));
  const touched = (f: IssueFact) => Math.max(Date.parse(f.createdAt), Date.parse(f.doneAt ?? f.createdAt), ...f.slices.map((x) => Date.parse(x.started)));
  const facts = inScope.filter((f) => touched(f) >= from);
  const last = inScope.length ? Math.max(...inScope.map(touched)) : undefined;
  const first = inScope.length ? Math.min(...inScope.map((f) => Date.parse(f.createdAt))) : undefined;
  const count = (xs: string[]) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count);
  };
  return ok({
    issues: inScope.length,
    inLookback: facts.length,
    ...(last !== undefined ? { lastActivity: iso(last) } : {}),
    ...(first !== undefined ? { firstActivity: iso(first) } : {}),
    capped: facts.length > 5000,
    cap: 5000,
    types: count(facts.map((f) => f.typeName)),
    labels: count(facts.flatMap((f) => f.labels)),
    components: { withComponent: facts.filter((f) => f.components.length).length, withEpic: facts.filter((f) => f.epicKey).length },
    withWorklogs: facts.filter((f) => f.hoursSource === 'logged').length,
    withStatusHistory: facts.filter((f) => f.hoursSource === 'estimate').length,
  });
}

/* ---------- the router ---------- */
export function answerCaseUi(name: UiApiName, payload: unknown, ctx: HarnessCtx): ApiResponse<unknown> | undefined {
  switch (name) {
    case 'previewCase': {
      const p = payload as UiPayload<'previewCase'>;
      const m = ctx.mapOf(p.dataset, p.period);
      if (!m.ok) return m;
      try {
        return ok(planCase(m.data, p.dataset === 'sample' ? ctx.sampleFacts : ctx.siteFacts, p.areaId, { ...ctx.settings, ...pick(currentSettings(ctx)) }, p.overrides));
      } catch (e) {
        return fail('AREA_NOT_FOUND', e instanceof Error ? e.message : 'No such area.');
      }
    }
    case 'buildCase':
      return buildCase(ctx, payload as UiPayload<'buildCase'>);
    case 'getJob': {
      const id = (payload as UiPayload<'getJob'>).jobId;
      if (id.startsWith('dev-case-job:')) return ok(caseJob(ctx, id.slice('dev-case-job:'.length)));
      if (id === 'dev-seed-1') return ok(seedState().job);
      return undefined;
    }
    case 'getCase': {
      const id = (payload as UiPayload<'getCase'>).caseId;
      const c = allCases(ctx).find((x) => x.caseId === id);
      return c ? ok(c) : fail('INVALID_INPUT', 'That case does not exist, or it was removed.');
    }
    case 'listCases': {
      const d = (payload as UiPayload<'listCases'>).dataset;
      return ok(allCases(ctx).filter((c) => c.dataset === d));
    }
    case 'markReworkDone': {
      const p = payload as UiPayload<'markReworkDone'>;
      const b = built.get(p.caseId);
      if (!b) return fail('INVALID_INPUT', 'The sample’s past cases are fixed examples. Build a case on your own data to mark it done.');
      const cur = advance(b, ctx.now);
      const next: ReworkCase = { ...cur, reworkDoneAt: p.doneAt ?? ctx.now, version: cur.version + 1 };
      next.verdict = verdictFor(next, cur.dataset === 'sample' ? ctx.sampleFacts : ctx.siteFacts, ctx.settings, ctx.now);
      b.row = next;
      return ok(next);
    }
    case 'saveSettings': {
      const p = payload as UiPayload<'saveSettings'>;
      const cur = currentSettings(ctx);
      if (param('conflict') === '1' && !conflictShown) {
        conflictShown = true;
        const theirs: Settings = { ...cur, version: cur.version + 1, lookbackDays: 180, hourlyRate: 95, currency: 'EUR' };
        saved = theirs;
        return fail('VERSION_CONFLICT', 'The settings were changed somewhere else since you opened them. Review the current values and save again.', { current: theirs });
      }
      if (p.expectedVersion !== cur.version) return fail('VERSION_CONFLICT', 'The settings were changed somewhere else since you opened them. Review the current values and save again.', { current: cur });
      const next = { ...cur, ...p.patch, version: cur.version + 1 } as Settings;
      for (const [k, v] of Object.entries(p.patch)) if (v === null || v === '') delete (next as unknown as Record<string, unknown>)[k];
      saved = next;
      return ok(next);
    }
    case 'listProjects':
      return ok(projects(ctx));
    case 'listSpaces':
      if (param('confluence') === 'off') return fail('CONFLUENCE_NOT_CONNECTED', 'Confluence is not connected to Undertow on this site.');
      return ok(SPACES);
    case 'previewScope':
      return scope(ctx, payload as UiPayload<'previewScope'>);
    case 'seedSample':
      if (param('admin') === 'no') return fail('FORBIDDEN', 'Creating the sample project needs a Jira administrator.');
      if (seedStarted === null) seedStarted = Date.now();
      return ok(seedState());
    case 'getSeed':
      return ok(seedState());
    case 'removeSample':
      seedStarted = null;
      return ok(seedState());
    default:
      return undefined;
  }
}

/** The parts of saved settings that change a plan (rate, currency, window). */
function pick(s: Settings): Partial<Settings> {
  return { hourlyRate: s.hourlyRate, currency: s.currency, afterWindowWeeks: s.afterWindowWeeks };
}
