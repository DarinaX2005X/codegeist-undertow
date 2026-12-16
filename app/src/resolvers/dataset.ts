// One place that knows where a dataset's numbers come from (bundled memory, or Forge SQL after a sync), who may see
// them, and how stale they are. Every UI call that shows a map goes through here.
import type { ApiError, ErrorCode } from '../api/contract';
import { isPeriodKey } from '../engine/period';
import type { DatasetId, IssueFact, Job, MapResult, PeriodKey, Settings } from '../engine/types';
import { projectsNotBrowsable } from '../jira/access';
import { JiraRateLimited } from '../jira/client';
import { computeAndStore } from '../jobs/sync-maps';
import { startSync } from '../jobs/sync';
import { settingsFor, settingsHash } from '../storage/config';
import { getJob, isStale, loadDatasetState, type DatasetState, type JobEnvelope } from '../storage/jobstate';
import { KV } from '../storage/kvs';
import { defaultSettings, loadSettings } from '../storage/settings';
import { bundledFacts, bundledMap } from './bundled';
import type { Services } from './services';

/** Thrown by helpers and handlers, turned into `{ ok: false, error }` by the routing table. */
export class ApiFailure extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly extra: Partial<ApiError> = {},
  ) {
    super(message);
    this.name = 'ApiFailure';
  }
}

export function requireDataset(v: unknown): DatasetId {
  if (v === 'sample' || v === 'site') return v;
  throw new ApiFailure('INVALID_INPUT', 'Choose the sample or your Jira.');
}

export function requirePeriod(v: unknown, fallback: PeriodKey): PeriodKey {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v !== 'string' || !isPeriodKey(v)) throw new ApiFailure('INVALID_INPUT', 'That period is not one Undertow knows. Use the last 30, 90 or 180 days, a quarter, or a date range.');
  return v;
}

export function requireViewer(accountId: string | undefined): string {
  if (!accountId) throw new ApiFailure('FORBIDDEN', 'Undertow could not tell who is asking. Open it from Jira while signed in.');
  return accountId;
}

interface SeedRecordLite {
  accountId?: string;
  state?: string;
  projectKey?: string;
  anchor?: string;
}

export async function readSeed(svc: Services): Promise<SeedRecordLite | undefined> {
  return svc.kv.get<SeedRecordLite>(KV.seed);
}

/** `jira` once the sample project exists in the judge's Jira and has been synced through the real adapter; else the bundled one. */
export async function sampleSource(svc: Services, accountId?: string): Promise<{ source: 'bundled' | 'jira'; projectKey?: string }> {
  const seed = await readSeed(svc);
  if (seed?.state === 'done' && seed.projectKey) {
    const st = await loadDatasetState(svc.kv, 'sample');
    if (accountId && st.readAs && accountId !== st.readAs) return { source: 'bundled' };
    if (st.lastSyncAt) return { source: 'jira', projectKey: seed.projectKey };
  }
  return { source: 'bundled', ...(seed?.projectKey ? { projectKey: seed.projectKey } : {}) };
}

/** No shared permission cache. A project grant alone does not imply access to its restricted issues and worklogs. */
export async function deniedProjects(svc: Services, _accountId: string, _dataset: DatasetId, keys: readonly string[]): Promise<string[]> {
  return projectsNotBrowsable(svc.jira(), keys);
}

export const PRIVATE_MAP = 'Only the person who synced these projects can open this analysis. Use the sample, or ask for the published Jira epic or Confluence page.';

export function assertOwner(accountId: string, owner?: string): void {
  if (owner && owner !== accountId) throw new ApiFailure('FORBIDDEN', PRIVATE_MAP);
}

export async function assertMayRead(svc: Services, accountId: string, dataset: DatasetId, state: DatasetState): Promise<void> {
  assertOwner(accountId, state.readAs);
  if (state.lastSyncAt && !state.readAs) throw new ApiFailure('FORBIDDEN', PRIVATE_MAP);
  if (dataset === 'site') assertOwner(accountId, (await loadSettings(svc.kv)).ownerAccountId);
  const denied = await deniedProjects(svc, accountId, dataset, state.projectKeys);
  if (denied.length) {
    throw new ApiFailure('FORBIDDEN', `This map covers projects you cannot open (${denied.join(', ')}). Ask for access, or build a map of your own projects in settings.`);
  }
}

export interface DatasetView {
  dataset: DatasetId;
  source: 'bundled' | 'jira';
  userSettings: Settings;
  /** Settings the dataset is analysed with (the sample has its own). */
  settings: Settings;
  state: DatasetState;
  job?: JobEnvelope;
}

export async function viewDataset(svc: Services, dataset: DatasetId, accountId?: string): Promise<DatasetView> {
  const stored = await loadSettings(svc.kv);
  const userSettings = dataset === 'sample' && accountId && stored.ownerAccountId && accountId !== stored.ownerAccountId ? defaultSettings() : stored;
  const state = await loadDatasetState(svc.kv, dataset);
  const source = dataset === 'sample' ? (await sampleSource(svc, accountId)).source : 'jira';
  const job = state.lastJobId ? await getJob(svc.kv, state.lastJobId) : undefined;
  return { dataset, source, userSettings, settings: settingsFor(dataset, userSettings), state, ...(job ? { job } : {}) };
}

export const isRunning = (job?: Job): boolean => !!job && (job.state === 'queued' || job.state === 'running' || job.state === 'waiting_rate_limit');

/**
 * A viewer opening Undertow on a synced dataset whose last sync is older than six hours starts an incremental one,
 * as themselves. Best effort: a failure here never breaks the screen the viewer asked for.
 */
export async function autoSync(svc: Services, accountId: string, v: DatasetView): Promise<JobEnvelope | undefined> {
  if (v.userSettings.ownerAccountId !== accountId || v.state.readAs !== accountId) return undefined;
  if (v.dataset !== 'site' || v.source !== 'jira' || !v.userSettings.projectKeys.length || !v.state.lastSyncAt || isRunning(v.job) || !isStale(v.state, svc.now())) return undefined;
  try {
    const r = await startSync(svc.syncDeps, { dataset: 'site', accountId, projectKeys: v.userSettings.projectKeys, lookbackDays: v.userSettings.lookbackDays, mode: 'auto' });
    return r.job;
  } catch (e) {
    if (!(e instanceof JiraRateLimited)) console.error('auto sync not started', e);
    return undefined;
  }
}

export interface MapAccess {
  map: MapResult;
  stale: boolean;
  job?: JobEnvelope;
  view: DatasetView;
}

/** The map of a dataset and period for a viewer: permission check, snapshot or computation, staleness, running job. */
export async function mapAccess(svc: Services, accountId: string, dataset: DatasetId, period: PeriodKey): Promise<MapAccess> {
  await svc.migrate();
  const view = await viewDataset(svc, dataset, accountId);
  const now = svc.now();
  if (view.source === 'bundled') return { map: bundledMap(now, period, view.userSettings), stale: false, view };

  if (dataset === 'site' && !view.userSettings.projectKeys.length) {
    throw new ApiFailure('NOT_CONFIGURED', 'Choose the Jira projects to analyse first.');
  }
  if (!view.state.lastSyncAt) {
    throw new ApiFailure('NOT_SYNCED', isRunning(view.job) ? 'The first sync is still running.' : 'Nothing has been read from Jira yet. Start the sync.');
  }
  await assertMayRead(svc, accountId, dataset, view.state);

  const hash = settingsHash(view.settings);
  let map = await svc.repo.getSnapshot(dataset, period, hash);
  if (!map) {
    // a custom period, or settings changed since the last sync: computed from the stored facts and kept as a snapshot
    const facts = await svc.repo.loadFacts(dataset);
    map = await computeAndStore(svc.repo, { dataset, facts, settings: view.userSettings, now, syncVersion: view.state.syncVersion, notes: view.state.notes }, period);
  }
  const started = await autoSync(svc, accountId, view);
  const job = started ?? view.job;
  return { map, stale: isStale(view.state, now) && dataset === 'site', ...(job ? { job } : {}), view };
}

/** Facts for planning, similar issues and verdicts. */
export async function factsOf(svc: Services, view: DatasetView): Promise<IssueFact[]> {
  return view.source === 'bundled' ? bundledFacts(svc.now()) : svc.repo.loadFacts(view.dataset);
}
