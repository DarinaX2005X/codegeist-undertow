import { EXAMPLE_AS_OF } from '../../../../src/sample/clock';
// Local harness for Vite dev outside Jira: answers the UI API in the browser by running the real engine on the bundled
// sample, so the screens are opened and shot on localhost with real numbers. Never part of the production build
// (client.ts imports it only behind import.meta.env.DEV).
//
// Force a state of the map with ?state=<name> in the page address (kept across in-app navigation):
//   sample (default)   the bundled sample, as on a fresh install
//   site               Your Jira, synced (the sample's facts stand in for a site)
//   not-configured     Your Jira chosen, nothing analysed yet
//   first-sync         Your Jira being read for the first time, no map yet
//   syncing            Your Jira being re-read, the last map kept
//   rate-limited       Jira is limiting requests, the job continues at a time
//   failed             the last sync failed, the previous map kept
//   stale              the map is older than six hours and is being updated
//   no-hours           issues exist but none has worklogs or time in progress
//   no-leak            hours exist (estimated only) but no bugs, incidents, reopens or feature tax: nothing leaks
//   forbidden          the map covers projects the viewer cannot open
//   loading            every call hangs: the loading frame
//   error              every call fails with INTERNAL
import type { ApiResponse, DevActivity, MapView, Overview, UiApiName, UiData, UiPayload } from '@contract';
import { computeMap, planCase, verdictFor, EngineError } from '../../../../src/engine';
import type { DatasetId, IssueFact, Job, MapResult, PeriodKey, ReworkCase, Settings } from '../../../../src/engine';
import { anchorOf, loadSample, loadSampleCases, loadSampleDebtNotes, sampleSettings } from '../../../../src/sample';

/* case-ui's own dev answers (cases/devHarness.ts): the case, settings and first-run calls. Picked up when the file
   exists, so this harness never breaks while it is being written. */
interface CaseUiHarness {
  patchOverview?: (o: Overview) => Overview;
  answerCaseUi?: (
    name: UiApiName,
    payload: unknown,
    ctx: { sampleFacts: IssueFact[]; siteFacts: IssueFact[]; settings: Settings; now: string; mapOf: (dataset: DatasetId, period: PeriodKey) => ApiResponse<MapView> },
  ) => ApiResponse<unknown> | undefined;
}
const caseUi: CaseUiHarness = Object.values(import.meta.glob<CaseUiHarness>('../cases/devHarness.ts', { eager: true }))[0] ?? {};

export type ForcedState =
  | 'sample' | 'site' | 'not-configured' | 'first-sync' | 'syncing' | 'rate-limited' | 'failed' | 'stale' | 'no-hours' | 'no-leak' | 'forbidden' | 'loading' | 'error';

export function forcedState(): ForcedState {
  const s = new URLSearchParams(window.location.search).get('state');
  return (s as ForcedState) || 'sample';
}

const now = new Date().toISOString();
const anchor = anchorOf(EXAMPLE_AS_OF);
const settings = sampleSettings();
const sampleFacts: IssueFact[] = loadSample(anchor);
const siteFacts: IssueFact[] = loadSample(anchorOf(now)).map((f) => ({ ...f, dataset: 'site' }));
const noHourFacts: IssueFact[] = siteFacts.map((f) => ({ ...f, slices: [] }));
/* like a big platform project read for the first time: no bugs or incidents, nothing reopened, no worklogs,
   finished work that is not typed as features; hours only from time in progress */
const noLeakFacts: IssueFact[] = siteFacts.map((f) => ({
  ...f,
  kind: f.kind === 'debt' ? 'debt' : 'other',
  reopenedAt: [],
  hoursSource: 'estimate',
  slices: f.slices.map((sl) => ({ ...sl, source: 'status' as const })),
}));

const mapCache = new Map<string, MapResult>();
function mapOf(facts: IssueFact[], tag: string, period: PeriodKey): MapResult {
  const k = `${tag}|${period}`;
  let m = mapCache.get(k);
  if (!m) {
    m = computeMap(facts, settings, period, tag==='sample'?EXAMPLE_AS_OF:now);
    if (tag !== 'sample') m = { ...m, dataset: 'site' };
    mapCache.set(k, m);
  }
  return m;
}

const minutesAgo = (n: number) => new Date(Date.parse(now) - n * 60_000).toISOString();
const minutesAhead = (n: number) => new Date(Date.parse(now) + n * 60_000).toISOString();

function job(state: Job['state'], extra: Partial<Job> = {}): Job {
  return { jobId: 'dev-job-1', kind: 'sync', dataset: 'site', state, processed: 1240, total: 3108, startedAt: minutesAgo(3), heartbeatAt: minutesAgo(0), ...extra };
}

function siteJob(s: ForcedState): Job | undefined {
  if (s === 'first-sync' || s === 'syncing' || s === 'stale') return job('running');
  if (s === 'rate-limited') return job('waiting_rate_limit', { resumeAt: minutesAhead(7) });
  if (s === 'failed') return job('failed', { processed: 840, error: { code: 'FORBIDDEN', message: 'Jira refused to list worklogs in project SRCH: you need the "Browse projects" permission there.' } });
  return undefined;
}

const ok = <T>(data: T): ApiResponse<T> => ({ ok: true, data });
const fail = <T>(code: Extract<ApiResponse<T>, { ok: false }>['error']['code'], message: string, retryable = false): ApiResponse<T> => ({
  ok: false,
  error: { code, message, retryable },
});

function sampleCases(): ReworkCase[] {
  return loadSampleCases(anchor).map((c) => ({ ...c, verdict: verdictFor(c, sampleFacts, settings, EXAMPLE_AS_OF) }));
}

function overview(s: ForcedState): Overview {
  const configured = !['sample', 'not-configured'].includes(s);
  return {
    settings: { ...settings, projectKeys: !configured ? [] : s === 'no-leak' ? ['PLAT'] : ['PAY', 'CHK', 'SRCH'] },
    isJiraAdmin: true,
    confluenceConnected: true,
    datasets: {
      sample: { source: 'bundled' },
      site: { configured, lastSyncAt: configured && s !== 'first-sync' ? minutesAgo(s === 'stale' ? 60 * 31 : 95) : undefined, job: siteJob(s) },
    },
  };
}

function getMap(s: ForcedState, p: UiPayload<'getMap'>): ApiResponse<MapView> {
  if (p.dataset === 'sample') return ok({ ...mapOf(sampleFacts, 'sample', p.period), stale: false });
  if (s === 'sample' || s === 'not-configured') return fail('NOT_CONFIGURED', 'Undertow has not analysed your Jira yet.');
  if (s === 'first-sync') return fail('NOT_SYNCED', 'Undertow is reading your Jira for the first time.', true);
  if (s === 'forbidden') return fail('FORBIDDEN', 'This map covers projects you cannot open: SRCH, OPS.');
  const facts = s === 'no-hours' ? noHourFacts : s === 'no-leak' ? noLeakFacts : siteFacts;
  const m = mapOf(facts, s === 'no-hours' ? 'nohours' : s === 'no-leak' ? 'noleak' : 'site', p.period);
  return ok({ ...m, stale: s === 'stale', job: siteJob(s) });
}

function getArea(s: ForcedState, p: UiPayload<'getArea'>): ApiResponse<UiData<'getArea'>> {
  const m = getMap(s, { dataset: p.dataset, period: p.period });
  if (!m.ok) return m;
  const a = m.data.areas.find((x) => x.area.id === p.areaId);
  if (!a) return fail('AREA_NOT_FOUND', `There is no area "${p.areaId}" in this map.`);
  const sample = p.dataset === 'sample';
  return ok({
    ...a,
    similarCases: sample ? sampleCases().filter((c) => c.areaId === p.areaId) : [],
    debtNotes: sample ? loadSampleDebtNotes(anchor).filter((n) => n.areaId === p.areaId) : [],
  });
}

function devActivity(p: UiPayload<'getDevActivity'>): DevActivity {
  if (p.dataset === 'sample')
    return { available: false, reason: 'Team suggestions use real Jira assignees. Open your own project to see them.', pullRequests: [], deployments: [], teams: [] };
  return {
    available: false,
    reason: 'The local preview does not connect to Teamwork Graph.',
    pullRequests: [],
    deployments: [],
    teams: [],
  };
}

export async function answer<N extends UiApiName>(name: N, payload: UiPayload<N>): Promise<ApiResponse<UiData<N>>> {
  const s = forcedState();
  if (s === 'loading') return new Promise(() => undefined);
  if (s === 'error') return fail('INTERNAL', 'Something went wrong on Undertow’s side. Try again.', true);
  try {
    return route(s, name, payload) as ApiResponse<UiData<N>>;
  } catch (e) {
    if (e instanceof EngineError) return fail(e.code, e.message);
    throw e;
  }
}

function route(s: ForcedState, name: UiApiName, payload: unknown): ApiResponse<unknown> {
  const mine = caseUi.answerCaseUi?.(name, payload, { sampleFacts, siteFacts, settings, now, mapOf: (d, p) => getMap(s, { dataset: d, period: p }) });
  if (mine) return mine;
  switch (name) {
    case 'getOverview':
      return ok(caseUi.patchOverview ? caseUi.patchOverview(overview(s)) : overview(s));
    case 'getMap':
      return getMap(s, payload as UiPayload<'getMap'>);
    case 'getArea':
      return getArea(s, payload as UiPayload<'getArea'>);
    case 'getDevActivity':
      return ok(devActivity(payload as UiPayload<'getDevActivity'>));
    case 'previewCase': {
      const p = payload as UiPayload<'previewCase'>;
      const m = getMap(s, { dataset: p.dataset, period: p.period });
      if (!m.ok) return m;
      return ok(planCase(m.data, p.dataset === 'sample' ? sampleFacts : siteFacts, p.areaId, settings, p.overrides));
    }
    case 'listCases':
      return ok((payload as UiPayload<'listCases'>).dataset === 'sample' ? sampleCases() : []);
    case 'getCase': {
      const c = sampleCases().find((x) => x.caseId === (payload as UiPayload<'getCase'>).caseId);
      return c ? ok(c) : fail('INVALID_INPUT', 'There is no such case.');
    }
    case 'startSync':
      return ok(job('running', { processed: 0, startedAt: now }));
    case 'getJob':
      return ok(siteJob(s) ?? job('done', { processed: 3108 }));
    default:
      return fail('NOT_CONFIGURED', `${name} is answered only inside Jira.`);
  }
}
