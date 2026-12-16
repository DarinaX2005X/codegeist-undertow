// The sync (PLAN > Reading a big Jira within Forge limits): one queue event reads up to 500 issues or 600 s, saves
// them, and pushes the next cursor; a lease keeps one sync per dataset; a 429 pushes the same cursor after Retry-After.
// The pipeline works on `SyncDeps`, so tests drive it with recorded Jira JSON and a forced 429; `sync` binds it to Forge.
import { randomUUID } from 'node:crypto';
import { Queue, type AsyncEvent } from '@forge/events';
import { estimateSlices, withAreas } from '../engine';
import type { DatasetId } from '../engine/types';
import { DAY } from '../engine/util';
import { jiraAsAccount, JiraHttpError, JiraRateLimited, type JiraClient } from '../jira/client';
import { fmtClock } from '../jira/format';
import { discoverFields, jqlString, loadSiteInfo, loadStatusCatalog, projectsWhereTaskIsFeature, readIssuePage, countIssues, searchIssues } from '../jira/read';
import { EVENT_BUDGET_MS, ISSUES_PER_EVENT, MAX_ISSUES, MAX_RATE_RETRIES, type SyncEnv, type SyncEventBody } from '../storage/events';
import { createJob, getJob, heartbeatLease, loadDatasetState, patchJob, releaseLease, acquireLease, saveDatasetState, type JobEnvelope } from '../storage/jobstate';
import { forgeKv, type Kv } from '../storage/kvs';
import { applyMigrations } from '../storage/migrations';
import { Repo } from '../storage/repo';
import { loadSettings } from '../storage/settings';
import { settingsFor } from '../storage/config';
import { forgeSql } from '../storage/sql';
import { refreshCases } from './sync-cases';
import { writeSnapshots } from './sync-maps';

export const SYNC_QUEUE_KEY = 'undertow-sync';
const FULL_SYNC_EVERY_MS = 28 * DAY;

export interface SyncDeps {
  kv: Kv;
  repo: Repo;
  jira: (accountId: string) => JiraClient;
  /** Pushes an event for this sync, optionally after a delay in seconds. */
  push: (body: SyncEventBody, delaySeconds?: number) => Promise<void>;
  now: () => string;
  newId: () => string;
  migrate: () => Promise<unknown>;
}

const queue = new Queue({ key: SYNC_QUEUE_KEY });

export function forgeSyncDeps(): SyncDeps {
  return {
    kv: forgeKv(),
    repo: new Repo(forgeSql()),
    jira: jiraAsAccount,
    push: async (body, delaySeconds) => {
      await queue.push({ body, ...(delaySeconds ? { delayInSeconds: Math.min(900, Math.max(1, Math.round(delaySeconds))) } : {}) });
    },
    now: () => new Date().toISOString(),
    newId: () => randomUUID(),
    migrate: applyMigrations,
  };
}

// ---------- starting ----------

export interface StartSyncOptions {
  dataset: DatasetId;
  /** The real user the reads are made as. */
  accountId: string;
  projectKeys: readonly string[];
  lookbackDays: number;
  /** `auto` (default): full the first time, after a scope change and every four weeks; otherwise incremental. */
  mode?: 'auto' | 'full' | 'incremental';
}

export interface StartSyncResult {
  job: JobEnvelope;
  /** False when a sync of this dataset was already running: that job is returned and nothing is started twice. */
  started: boolean;
}

export async function startSync(deps: SyncDeps, opts: StartSyncOptions): Promise<StartSyncResult> {
  const now = deps.now();
  const jobId = deps.newId();
  const lease = await acquireLease(deps.kv, opts.dataset, jobId, now);
  if (!lease.acquired) {
    const running = await getJob(deps.kv, lease.holder.jobId);
    if (running) return { job: running, started: false };
    // the lease points at a job record that is gone: take over
    await releaseLease(deps.kv, opts.dataset, lease.holder.jobId);
    return startSync(deps, opts);
  }
  const state = await loadDatasetState(deps.kv, opts.dataset);
  const keys = [...new Set(opts.projectKeys)].sort();
  const sameScope = JSON.stringify(keys) === JSON.stringify([...state.projectKeys].sort()) && opts.lookbackDays === state.lookbackDays;
  const wantFull =
    opts.mode === 'full' ||
    (state.lastSyncAt !== undefined && opts.accountId !== state.readAs) ||
    ((opts.mode ?? 'auto') === 'auto' && (!state.lastSyncAt || !sameScope || state.stale === true || !state.lastFullSyncAt || Date.parse(now) - Date.parse(state.lastFullSyncAt) > FULL_SYNC_EVERY_MS));
  const job = await createJob(deps.kv, 'sync', opts.dataset, now, jobId);
  const body: SyncEventBody = {
    jobId,
    dataset: opts.dataset,
    accountId: opts.accountId,
    mode: wantFull ? 'full' : 'incremental',
    phase: 'init',
    syncVersion: state.syncVersion + 1,
    startedAt: now,
    projectKeys: keys,
    lookbackDays: opts.lookbackDays,
    queries: [],
    queryIndex: 0,
    processed: 0,
    attempt: 0,
    capped: false,
  };
  await saveDatasetState(deps.kv, opts.dataset, { ...state, lastJobId: jobId });
  try {
    await deps.push(body);
  } catch (e) {
    await patchJob(deps.kv, jobId, { state: 'failed', error: { code: 'INTERNAL', message: 'Undertow could not queue the sync. Try again.' } });
    await releaseLease(deps.kv, opts.dataset, jobId);
    throw e;
  }
  return { job, started: true };
}

// ---------- the consumer ----------

export async function sync(event: AsyncEvent): Promise<void> {
  await runSyncEvent(forgeSyncDeps(), event.body as unknown as SyncEventBody);
}

function failure(e: unknown): { code: string; message: string } {
  if (e instanceof JiraHttpError) {
    if (e.status === 401 || e.status === 403) {
      return { code: 'FORBIDDEN', message: `Jira did not let Undertow read as the person who started the sync (${e.what}: HTTP ${e.status}). Open Undertow as that person, then start the sync again.` };
    }
    if (e.status === 400) return { code: 'INVALID_INPUT', message: `Jira did not accept the question Undertow asked (${e.what}${e.detail ? `: ${e.detail}` : ''}). Check the projects chosen in settings.` };
    return { code: 'INTERNAL', message: `Jira answered ${e.what} with HTTP ${e.status}. Try again in a few minutes.` };
  }
  return { code: 'INTERNAL', message: `The sync stopped: ${e instanceof Error ? e.message : String(e)}` };
}

/** One queue event of a sync. Never throws: a failure ends the job as `failed` and keeps the previous snapshot. */
export async function runSyncEvent(deps: SyncDeps, body: SyncEventBody): Promise<void> {
  const b: SyncEventBody = JSON.parse(JSON.stringify(body)) as SyncEventBody;
  // fencing: an event of a job that no longer holds the lease (superseded, finished or failed) is dropped
  if (!(await heartbeatLease(deps.kv, b.dataset, b.jobId, deps.now()))) return;
  const job = await getJob(deps.kv, b.jobId);
  if (!job || job.state === 'done' || job.state === 'failed') return;
  try {
    await deps.migrate();
    await patchJob(deps.kv, b.jobId, { state: 'running', clearResume: true });
    if (b.phase === 'init') await initPhase(deps, b);
    if (b.phase === 'read') {
      await readPhase(deps, b);
      await deps.push(b); // the next page budget, or the finish phase in an event of its own
      return;
    }
    if (b.phase === 'finish') await finishPhase(deps, b);
  } catch (e) {
    if (e instanceof Fenced) return;
    if (e instanceof JiraRateLimited) {
      if (b.attempt >= MAX_RATE_RETRIES) {
        await failJob(deps, b, { code: 'RATE_LIMITED', message: `Jira kept limiting requests after ${MAX_RATE_RETRIES} tries. Start the sync again in a few minutes; it continues from where it stopped.` });
        return;
      }
      b.attempt += 1;
      const at = new Date(Date.parse(deps.now()) + e.retryAfterSeconds * 1000).toISOString();
      await patchJob(deps.kv, b.jobId, { state: 'waiting_rate_limit', resumeAt: at, message: `Jira is limiting requests, continuing at ${fmtClock(at)}` });
      await deps.push(b, e.retryAfterSeconds);
      return;
    }
    console.error('sync failed', b.jobId, e);
    await failJob(deps, b, failure(e));
  }
}

async function failJob(deps: SyncDeps, b: SyncEventBody, error: { code: string; message: string }): Promise<void> {
  await patchJob(deps.kv, b.jobId, { state: 'failed', error, message: error.message });
  await releaseLease(deps.kv, b.dataset, b.jobId);
}

// ---------- init: what the site is like, and which questions to ask ----------

async function initPhase(deps: SyncDeps, b: SyncEventBody): Promise<void> {
  const jira = deps.jira(b.accountId);
  const settings = await loadSettings(deps.kv);
  const kindMap = settings.kindMap;
  const site = await loadSiteInfo(jira, new Date(deps.now()));
  const { catalog, names } = await loadStatusCatalog(jira);
  const fields = await discoverFields(jira);
  const taskIsFeature = await projectsWhereTaskIsFeature(jira, b.projectKeys, kindMap);
  const cases = (await deps.repo.listCases(b.dataset)).filter((c) => c.epicKey).map((c) => c.epicKey as string);
  const caseEpicKeys = [...new Set(cases)].filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k)).sort().slice(0, 50);
  const env: SyncEnv = {
    siteUrl: site.siteUrl,
    utcOffsetMinutes: site.utcOffsetMinutes,
    kindMap,
    taskIsFeatureProjects: taskIsFeature,
    ...fields,
    catalog,
    statusNames: names,
    caseEpicKeys,
  };
  b.env = env;

  const scope = `project in (${b.projectKeys.map(jqlString).join(', ')})`;
  const state = await loadDatasetState(deps.kv, b.dataset);
  const sinceMinutes = state.lastSyncAt ? Math.max(15, Math.ceil((Date.parse(b.startedAt) - (Date.parse(state.lastSyncAt) - 10 * 60_000)) / 60_000)) : 0;
  const window = b.mode === 'full' || !sinceMinutes ? `updated >= -${b.lookbackDays}d` : `updated >= -${sinceMinutes}m`;
  b.queries = [{ label: 'main', jql: `${scope} AND ${window} ORDER BY updated DESC` }];
  if (caseEpicKeys.length) {
    const list = caseEpicKeys.join(',');
    b.queries.push({ label: 'cases', jql: `key in (${list}) OR parent in (${list}) ORDER BY key` });
  }
  const count = await countIssues(jira, b.queries[0]?.jql ?? '');
  if (count !== undefined) b.total = Math.min(count, MAX_ISSUES);
  await patchJob(deps.kv, b.jobId, { state: 'running', ...(b.total !== undefined ? { total: b.total } : {}), message: 'Reading issues from Jira' });
  b.phase = 'read';
}

// ---------- read: pages of issues into facts ----------

/** Reads pages until the event's budget is spent or the queries are exhausted (then the phase becomes `finish`). */
async function readPhase(deps: SyncDeps, b: SyncEventBody): Promise<void> {
  const env = b.env;
  if (!env) throw new Error('The sync lost its start-up information.');
  const jira = deps.jira(b.accountId);
  const settings = settingsFor(b.dataset, await loadSettings(deps.kv));
  const startedMs = Date.parse(deps.now());
  let handled = 0;
  const extra = [env.storyPointsField, env.epicLinkField].filter((f): f is string => !!f);
  const pageEnv = {
    ctx: {
      dataset: b.dataset,
      siteUrl: env.siteUrl,
      kindMap: env.kindMap,
      taskIsFeatureProjects: new Set(env.taskIsFeatureProjects),
      ...(env.storyPointsField ? { storyPointsField: env.storyPointsField } : {}),
      ...(env.epicLinkField ? { epicLinkField: env.epicLinkField } : {}),
    },
    catalog: env.catalog,
    statusNames: env.statusNames,
    startedAfterMs: Date.parse(b.startedAt) - b.lookbackDays * DAY,
  };

  for (;;) {
    const q = b.queries[b.queryIndex];
    if (!q) {
      if (!b.epicsChecked) {
        // epics that issues point to but that were not read themselves (other project, older than the lookback): their names are the areas
        b.epicsChecked = true;
        const missing = await deps.repo.missingEpicKeys(b.dataset);
        if (missing.length) b.queries.push({ label: 'epics', jql: `key in (${missing.filter((k) => /^[A-Z][A-Z0-9_]+-\d+$/.test(k)).join(',')}) ORDER BY key` });
        continue;
      }
      b.phase = 'finish';
      return;
    }
    if (handled >= ISSUES_PER_EVENT || Date.parse(deps.now()) - startedMs >= EVENT_BUDGET_MS) return;

    const page = await searchIssues(jira, q.jql, q.nextPageToken, extra);
    let issues = page.issues ?? [];
    let more = !!page.nextPageToken;
    if (q.label === 'main') {
      const room = MAX_ISSUES - b.processed;
      if (issues.length >= room) {
        if (issues.length > room || more) b.capped = true;
        issues = issues.slice(0, room);
        more = false;
      }
    }
    const { items } = await readIssuePage(jira, issues, pageEnv);
    const facts = items.map((n) => n.fact);
    // areas that depend on the issue alone now; incidents that inherit from linked issues are completed in the finish phase
    await deps.repo.upsertFacts(b.dataset, withAreas(facts, settings), b.syncVersion);
    await deps.repo.replaceIntervals(b.dataset, new Map(items.map((n) => [n.fact.id, n.intervals.map((i) => ({ from: i.from, to: i.to, ...(i.assigneeId ? { assigneeId: i.assigneeId } : {}) }))])));

    if (q.label === 'main') b.processed += facts.length;
    handled += facts.length;
    b.attempt = 0;
    if (more && page.nextPageToken) q.nextPageToken = page.nextPageToken;
    else {
      q.done = true;
      delete q.nextPageToken;
      b.queryIndex += 1;
    }
    if (!(await heartbeatLease(deps.kv, b.dataset, b.jobId, deps.now()))) throw new Fenced();
    await patchJob(deps.kv, b.jobId, { processed: b.processed, state: 'running', message: 'Reading issues from Jira' });
  }
}

/** This job lost its lease while working: its events stop quietly. */
class Fenced extends Error {}

// ---------- finish: estimates, cleanup, maps ----------

async function finishPhase(deps: SyncDeps, b: SyncEventBody): Promise<void> {
  const env = b.env;
  if (!env) throw new Error('The sync lost its start-up information.');
  const repo = deps.repo;
  await patchJob(deps.kv, b.jobId, { message: 'Calculating the map' });

  // estimate rule over every in-progress stretch of the issues that have no worklogs
  const estimateIds = new Set(await repo.estimateIssueIds(b.dataset));
  const intervals = (await repo.loadIntervals(b.dataset))
    .filter((i) => estimateIds.has(i.issueId))
    .map((i) => ({ issueId: i.issueId, ...(i.assigneeId ? { assigneeId: i.assigneeId } : {}), from: i.from, to: i.to ?? b.startedAt }));
  await repo.replaceEstimateSlices(b.dataset, estimateSlices(intervals, { utcOffsetMinutes: env.utcOffsetMinutes }));

  if (b.mode === 'full') await repo.deleteFactsBefore(b.dataset, b.syncVersion);

  const userSettings = await loadSettings(deps.kv);
  const settings = settingsFor(b.dataset, userSettings);
  const facts = await repo.loadFacts(b.dataset);
  const attributed = withAreas(facts, settings);
  const changed = attributed.filter((f, i) => JSON.stringify(f.areas) !== JSON.stringify(facts[i]?.areas)).map((f) => ({ issueId: f.id, areas: f.areas }));
  if (changed.length) await repo.updateAreas(b.dataset, changed);

  const notes: string[] = [];
  if (b.capped) notes.push(`Analysed the ${MAX_ISSUES.toLocaleString('en-US')} most recently updated issues; older ones were left out. Narrow the projects or the lookback to cover the rest.`);
  const now = deps.now();
  const inputs = { dataset: b.dataset, facts: attributed, settings: userSettings, now, syncVersion: b.syncVersion, notes };
  await writeSnapshots(repo, inputs, b.lookbackDays);
  await repo.pruneSnapshots(b.dataset, b.syncVersion);
  await refreshCases(repo, b.dataset, attributed, settings, now);

  const prev = await loadDatasetState(deps.kv, b.dataset);
  await saveDatasetState(deps.kv, b.dataset, {
    ...prev,
    syncVersion: b.syncVersion,
    lastSyncAt: b.startedAt,
    ...(b.mode === 'full' ? { lastFullSyncAt: b.startedAt } : {}),
    projectKeys: b.projectKeys,
    lookbackDays: b.lookbackDays,
    notes,
    readAs: b.accountId,
    siteUrl: env.siteUrl,
    stale: false,
    lastJobId: b.jobId,
  });
  await patchJob(deps.kv, b.jobId, {
    state: 'done',
    processed: b.processed,
    total: b.processed,
    message: `${b.mode === 'full' ? 'Full' : 'Incremental'} sync done: ${attributed.length} issues in the map.`,
  });
  await releaseLease(deps.kv, b.dataset, b.jobId);
}
