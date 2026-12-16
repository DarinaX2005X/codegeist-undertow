// Putting the sample product into the judge's Jira, and taking it out again (PLAN > "The sample in the judge's own
// Jira"; stage 02.4.1). A state machine on the `seed` KVS record, resumable at every step:
//
//   start (resolver, as the viewer)   project TIDE, its components, the issue types, then one queue event
//   issues     epics, issues, sub-tasks in bulk (50 a call); every created issue is recorded in SQL `seed_map`
//   details    per issue: the full dates property, its worklogs, its status path (Done, reopens)
//   links      one "relates to" link per incident/bug pair
//   sync       startSync(dataset 'sample') reads TIDE back through the real adapter
//   syncing    waits for that sync; only then the record says `done` and the sample turns Jira-backed
//
// Nothing is done twice: an issue exists once it is in `seed_map` (kind issue/epic) and is finished once it has a
// `done` row. Work in flight when an event dies is remembered as `inflight`; the next event finds out what Jira already
// has (the property of each issue, the worklogs, the status changes, the links) and carries on from there.
// The sample key (PAY-345) lives in the issue property `undertow.seed.sampleKey` and in the description; summaries and
// labels stay exactly the sample's. Worklogs and changes are made as the person who clicked (impersonation), so a
// human is the author; their original author's name is in the worklog comment.
import type { SeedState } from '../api/contract';
import type { Job } from '../engine/types';
import { JiraHttpError, type JiraClient } from '../jira/client';
import { zoneOffsetMinutes } from '../jira/read';
import {
  SEED_LOOKBACK_DAYS,
  DEFAULT_PROJECT_KEY,
  buildSeedPlan,
  statusPath,
  type PlannedIssue,
  type SeedPlan,
} from '../jira/seed/plan';
import {
  SeedFailure,
  SeedPause,
  Transitions,
  addWorklog,
  bulkCreate,
  createComponents,
  createLink,
  createPayload,
  createProject,
  editFields,
  ensureTimeTracking,
  hasProperty,
  listProjectIssues,
  pacedClient,
  projectExists,
  putProperty,
  readDeferredFields,
  readExisting,
  readIssueTypes,
  readViewer,
  runPool,
  trashProject,
  type DeferredField,
  type TypeIds,
} from '../jira/seed/jira';
import type { TypeRole } from '../jira/seed/plan';
import { anchorOf, sampleSource, type SampleFile } from '../sample';
import { fmtClock } from '../jira/format';
import { createJob, emptyDatasetState, getJob, patchJob, saveDatasetState } from '../storage/jobstate';
import { KV, type Kv } from '../storage/kvs';
import type { Repo, SeedMapRow } from '../storage/repo';
import type { StartSyncOptions, StartSyncResult } from './sync';

export const SEED_QUEUE_KEY = 'undertow-seed';
const LEASE_KEY = 'lease:seed';
const LOCK_KEY = 'seed:lock';
const LEASE_STALE_MS = 3 * 60_000;
/** A running seed whose job has not moved for this long is nudged by a second click. */
const NUDGE_AFTER_MS = 4 * 60_000;
const SYNC_WAIT_SECONDS = 15;
const SYNC_GIVE_UP_MS = 20 * 60_000;
const ISSUE_BATCH = 50;
const DETAIL_CHUNK = 24;
const LINK_CHUNK = 25;
const MAX_ATTEMPTS = 3;
const MAX_LEASE_WAITS = 40;

export type SeedStage = 'setup' | 'issues' | 'details' | 'links' | 'sync' | 'syncing';

/** The `seed` KVS record. The resolver reads `state`, `projectKey`, `jobId` and `counts`; the rest is the seeder's own. */
export interface SeedRecord {
  state: 'running' | 'syncing' | 'done' | 'failed' | 'removed';
  projectKey?: string;
  projectId?: string;
  anchor?: string;
  jobId?: string;
  counts: SeedState['counts'];
  stage?: SeedStage;
  accountId?: string;
  utcOffsetMinutes?: number;
  siteUrl?: string;
  typeIds?: TypeIds;
  deferred?: Record<TypeRole, DeferredField[]>;
  /** Whether the bulk create keeps issue properties; learnt from the first batch (undefined = not yet known). */
  inlineProperty?: boolean;
  inflight?: { stage: 'issues' | 'details' | 'links'; ids: string[] };
  syncJobId?: string;
  attempts?: number;
  error?: { code: string; message: string };
  startedAt?: string;
  finishedAt?: string;
}

export interface SeedEventBody {
  [key: string]: unknown;
  jobId: string;
  accountId: string;
  /** Times this event waited for another event of the same job to let go of the lease. */
  waits?: number;
}

export interface SeedDeps {
  kv: Kv;
  repo: Repo;
  file: SampleFile;
  /** Jira as the person who clicked, for the consumer (impersonation). */
  jira: (accountId: string) => JiraClient;
  push: (body: SeedEventBody, delaySeconds?: number) => Promise<void>;
  startSync: (opts: StartSyncOptions) => Promise<StartSyncResult>;
  now: () => string;
  newId: () => string;
  sleep: (ms: number) => Promise<void>;
  migrate: () => Promise<unknown>;
  concurrency?: number;
  eventBudgetMs?: number;
}

const emptyCounts = (): SeedState['counts'] => ({ issues: 0, worklogs: 0, links: 0 });

const isRunning = (s: SeedRecord['state'] | undefined): boolean => s === 'running' || s === 'syncing';

export async function readSeedRecord(kv: Kv): Promise<SeedRecord | undefined> {
  return kv.get<SeedRecord>(KV.seed);
}

export async function seedStateOf(deps: Pick<SeedDeps, 'kv'>): Promise<SeedState> {
  const rec = await readSeedRecord(deps.kv);
  const job = rec?.jobId ? await getJob(deps.kv, rec.jobId) : undefined;
  return { ...(job ? { job } : {}), ...(rec?.projectKey ? { projectKey: rec.projectKey } : {}), counts: rec?.counts ?? emptyCounts() };
}

const planOf = (deps: SeedDeps, rec: SeedRecord): SeedPlan => {
  if (!rec.anchor) throw new SeedFailure('INTERNAL', 'The sample seed lost its start-up information. Remove the sample project and start again.');
  return buildSeedPlan(deps.file, { anchor: rec.anchor, utcOffsetMinutes: rec.utcOffsetMinutes ?? 0 });
};

const totalUnits = (plan: SeedPlan): number => plan.counts.issues + plan.counts.worklogs + plan.counts.links;

// ---------- start ----------

/**
 * One explicit click. Runs in the resolver as the viewer: creates the project (the viewer is its lead), its components and
 * reads the issue types, then hands the long part to the queue. A second click while it runs returns the same state.
 */
export async function startSeed(deps: SeedDeps, viewer: JiraClient, accountId: string): Promise<SeedState> {
  await deps.migrate();
  const rec = await readSeedRecord(deps.kv);
  const now = deps.now();

  if (rec?.state === 'done' && rec.projectKey) {
    if (await projectExists(viewer, rec.projectKey)) return seedStateOf(deps); // already there: nothing to do
    await wipeLocal(deps, rec); // someone removed it in Jira
  } else if (isRunning(rec?.state) && rec?.jobId) {
    const job = await getJob(deps.kv, rec.jobId);
    const quietFor = job ? Date.parse(now) - Date.parse(job.heartbeatAt) : Infinity;
    if (job && job.state !== 'waiting_rate_limit' && quietFor > NUDGE_AFTER_MS && rec.stage !== 'setup') {
      // the event chain died: one more event picks up from the record (the lease keeps it single)
      await patchJob(deps.kv, rec.jobId, { heartbeatAt: now });
      await deps.push({ jobId: rec.jobId, accountId: rec.accountId ?? accountId });
    }
    return seedStateOf(deps);
  } else if (rec?.state === 'failed' && rec.projectKey && rec.jobId) {
    return resume(deps, viewer, rec, accountId);
  }

  // a fresh start; the lock keeps two near-simultaneous clicks from making two projects
  if (!(await deps.kv.setIfAbsent(LOCK_KEY, { at: now }, 120))) return seedStateOf(deps);
  try {
    const current = await readSeedRecord(deps.kv);
    if (current && current.state !== 'removed' && current.state !== 'failed') return seedStateOf(deps);
    return await freshStart(deps, viewer, accountId);
  } finally {
    await deps.kv.delete(LOCK_KEY);
  }
}

async function freshStart(deps: SeedDeps, viewer: JiraClient, accountId: string): Promise<SeedState> {
  const now = deps.now();
  const me = await readViewer(viewer);
  await ensureTimeTracking(viewer);
  const created = await createProject(viewer, {
    firstKey: DEFAULT_PROJECT_KEY,
    name: `${deps.file.product.name} (Undertow sample)`,
    description: `${deps.file.product.name}: ${deps.file.product.tagline}. A year of a small team's work, put here by Undertow so every number can be followed to real issues. Safe to remove.`,
    leadAccountId: me.accountId,
  });
  const jobId = deps.newId();
  const rec: SeedRecord = {
    state: 'running',
    projectKey: created.key,
    projectId: created.id,
    anchor: anchorOf(now),
    jobId,
    accountId,
    utcOffsetMinutes: zoneOffsetMinutes(me.timeZone, new Date(now)),
    siteUrl: me.siteUrl,
    counts: emptyCounts(),
    stage: 'setup',
    attempts: 0,
    startedAt: now,
  };
  await deps.kv.set(KV.seed, rec);
  await createJob(deps.kv, 'seed', 'sample', now, jobId);
  const plan = planOf(deps, rec);
  await patchJob(deps.kv, jobId, { total: totalUnits(plan), message: 'Creating the sample project' });
  return finishSetup(deps, viewer, rec);
}

/** Components, issue types and create-screen fields of the new project, then the first queue event. */
async function finishSetup(deps: SeedDeps, viewer: JiraClient, rec: SeedRecord): Promise<SeedState> {
  const jobId = rec.jobId as string;
  const projectKey = rec.projectKey as string;
  try {
    const plan = planOf(deps, rec);
    await createComponents(viewer, projectKey, plan.components);
    const typeIds = await readIssueTypes(viewer, projectKey);
    const deferred = await readDeferredFields(viewer, projectKey, typeIds);
    const next: SeedRecord = { ...rec, typeIds, deferred, stage: 'issues', state: 'running' };
    delete next.error;
    await deps.kv.set(KV.seed, next);
    await patchJob(deps.kv, jobId, { state: 'queued', clearError: true, message: 'Creating the sample issues', heartbeatAt: deps.now() });
    await deps.push({ jobId, accountId: rec.accountId as string });
  } catch (e) {
    const error = describe(e);
    await deps.kv.set(KV.seed, { ...rec, state: 'failed', error });
    await patchJob(deps.kv, jobId, { state: 'failed', error, message: error.message });
    throw new Error(error.message);
  }
  return seedStateOf(deps);
}

async function resume(deps: SeedDeps, viewer: JiraClient, rec: SeedRecord, accountId: string): Promise<SeedState> {
  const jobId = rec.jobId as string;
  const now = deps.now();
  const next: SeedRecord = { ...rec, state: 'running', accountId, attempts: 0 };
  delete next.error;
  if (rec.stage === 'syncing') next.stage = 'sync';
  if (rec.stage === 'setup' || !rec.typeIds || !rec.deferred) {
    await deps.kv.set(KV.seed, { ...next, stage: 'setup' });
    return finishSetup(deps, viewer, { ...next, stage: 'setup' });
  }
  await deps.kv.set(KV.seed, next);
  await patchJob(deps.kv, jobId, { state: 'queued', clearError: true, message: 'Continuing', heartbeatAt: now });
  await deps.push({ jobId, accountId });
  return seedStateOf(deps);
}

// ---------- removal ----------

export async function removeSeed(deps: SeedDeps, viewer: JiraClient): Promise<SeedState> {
  const rec = await readSeedRecord(deps.kv);
  if (!rec?.projectKey || rec.state === 'removed') return seedStateOf(deps);
  if (isRunning(rec.state) && rec.jobId) {
    const job = await getJob(deps.kv, rec.jobId);
    if (job && Date.parse(deps.now()) - Date.parse(job.heartbeatAt) < NUDGE_AFTER_MS) {
      throw new Error('The sample is still being put into Jira. Wait for it to finish, then remove it.');
    }
  }
  await trashProject(viewer, rec.projectKey);
  await wipeLocal(deps, rec);
  return seedStateOf(deps);
}

/** Forgets the sample project here: its facts, snapshots, the id map, the cases made on it. The Jira project is not touched. */
async function wipeLocal(deps: SeedDeps, rec: SeedRecord): Promise<void> {
  await deps.migrate();
  await deps.repo.clearDataset('sample');
  await deps.repo.clearSeedMap('sample');
  for (const c of await deps.repo.listCases('sample')) await deps.repo.deleteCase('sample', c.caseId);
  await saveDatasetState(deps.kv, 'sample', emptyDatasetState());
  await deps.kv.delete(LEASE_KEY);
  if (rec.jobId) await patchJob(deps.kv, rec.jobId, { state: 'done', message: 'The sample project was removed.' });
  await deps.kv.set(KV.seed, { state: 'removed', counts: emptyCounts() } satisfies SeedRecord);
}

// ---------- the consumer ----------

function describe(e: unknown): { code: string; message: string } {
  if (e instanceof SeedFailure) return { code: e.code, message: e.message };
  if (e instanceof JiraHttpError) {
    if (e.status === 401 || e.status === 403) return { code: 'FORBIDDEN', message: `Jira did not let Undertow write as you (${e.what}: HTTP ${e.status}). Open Undertow as a Jira administrator and try again.` };
    if (e.status === 400) return { code: 'INVALID_INPUT', message: `Jira did not accept part of the sample (${e.what}${e.detail ? `: ${e.detail}` : ''}).` };
    return { code: 'INTERNAL', message: `Jira answered ${e.what} with HTTP ${e.status}. Try again in a few minutes; the sample continues from where it stopped.` };
  }
  return { code: 'INTERNAL', message: `The sample stopped: ${e instanceof Error ? e.message : String(e)}` };
}

const permanent = (e: unknown): boolean => e instanceof SeedFailure || (e instanceof JiraHttpError && e.status >= 400 && e.status < 500 && e.status !== 408);

type StageResult = 'next' | 'yield' | { wait: number } | 'finished';

interface Ctx {
  deps: SeedDeps;
  jira: JiraClient;
  plan: SeedPlan;
  t0: number;
  budgetMs: number;
  rec: SeedRecord;
  transitions: Transitions;
  /** Something was done in this event: only then may the budget end it (so every event moves forward). */
  worked: boolean;
}

const over = (c: Ctx): boolean => c.worked && Date.parse(c.deps.now()) - c.t0 > c.budgetMs;

async function save(c: Ctx, patch: Partial<SeedRecord>, drop: (keyof SeedRecord)[] = []): Promise<void> {
  const next = { ...c.rec, ...patch };
  for (const k of drop) delete next[k];
  c.rec = next;
  await c.deps.kv.set(KV.seed, next);
}

async function takeLease(deps: SeedDeps, jobId: string): Promise<boolean> {
  const now = deps.now();
  const mine = { jobId, heartbeatAt: now };
  if (await deps.kv.setIfAbsent(LEASE_KEY, mine, 3600)) return true;
  const h = await deps.kv.get<{ jobId: string; heartbeatAt: string }>(LEASE_KEY);
  if (h && Date.parse(now) - Date.parse(h.heartbeatAt) < LEASE_STALE_MS) return false;
  await deps.kv.delete(LEASE_KEY);
  return deps.kv.setIfAbsent(LEASE_KEY, mine, 3600);
}

async function beat(c: Ctx, message: string, processed?: number): Promise<void> {
  c.worked = true;
  const now = c.deps.now();
  await c.deps.kv.set(LEASE_KEY, { jobId: c.rec.jobId, heartbeatAt: now }, 3600);
  await patchJob(c.deps.kv, c.rec.jobId as string, { state: 'running', message, heartbeatAt: now, ...(processed !== undefined ? { processed } : {}), clearResume: true });
}

/** One queue event of a seed. Never throws: a failure ends the job as `failed` and keeps what was done. */
export async function runSeedEvent(deps: SeedDeps, body: SeedEventBody): Promise<void> {
  const first = await readSeedRecord(deps.kv);
  // fencing: an event of a job that is not the current running one is dropped
  if (!first || first.jobId !== body.jobId || !isRunning(first.state) || first.stage === 'setup') return;
  if (!(await takeLease(deps, body.jobId))) {
    const waits = (body.waits ?? 0) + 1;
    if (waits <= MAX_LEASE_WAITS) await deps.push({ ...body, waits }, 30);
    return;
  }
  const jobId = body.jobId;
  let ctx: Ctx | undefined;
  try {
    await deps.migrate();
    const rec = (await readSeedRecord(deps.kv)) ?? first;
    const jira = pacedClient(deps.jira(rec.accountId ?? body.accountId), {
      concurrency: deps.concurrency ?? 8,
      sleep: deps.sleep,
      now: () => Date.parse(deps.now()),
      maxInlineWaitMs: 90_000,
    });
    ctx = { deps, jira, plan: planOf(deps, rec), t0: Date.parse(deps.now()), budgetMs: deps.eventBudgetMs ?? 540_000, rec, transitions: new Transitions(jira), worked: false };
    await beat(ctx, 'Putting the sample into Jira');
    ctx.worked = false;
    for (;;) {
      const stage = ctx.rec.stage;
      const r: StageResult =
        stage === 'issues' ? await stageIssues(ctx)
        : stage === 'details' ? await stageDetails(ctx)
        : stage === 'links' ? await stageLinks(ctx)
        : stage === 'sync' ? await stageSync(ctx)
        : stage === 'syncing' ? await stageSyncing(ctx)
        : 'finished';
      if (r === 'finished') return;
      if (r === 'yield') {
        await deps.push({ jobId, accountId: body.accountId });
        return;
      }
      if (r !== 'next') {
        await deps.push({ jobId, accountId: body.accountId }, r.wait);
        return;
      }
    }
  } catch (e) {
    await handleFailure(deps, body, ctx, e);
  } finally {
    const h = await deps.kv.get<{ jobId: string }>(LEASE_KEY);
    if (h?.jobId === jobId) await deps.kv.delete(LEASE_KEY);
  }
}

async function handleFailure(deps: SeedDeps, body: SeedEventBody, ctx: Ctx | undefined, e: unknown): Promise<void> {
  const jobId = body.jobId;
  const rec = (await readSeedRecord(deps.kv)) ?? ctx?.rec;
  if (!rec || rec.jobId !== jobId) return;
  if (e instanceof SeedPause) {
    const at = new Date(Date.parse(deps.now()) + e.retryAfterSeconds * 1000).toISOString();
    await patchJob(deps.kv, jobId, { state: 'waiting_rate_limit', resumeAt: at, message: `Jira is limiting requests, continuing at ${fmtClock(at)}` });
    await deps.push({ jobId, accountId: body.accountId }, Math.min(900, Math.max(1, e.retryAfterSeconds)));
    return;
  }
  const error = describe(e);
  const attempts = (rec.attempts ?? 0) + 1;
  if (!permanent(e) && attempts < MAX_ATTEMPTS) {
    console.error('seed event failed, retrying', jobId, e);
    await deps.kv.set(KV.seed, { ...rec, attempts });
    await patchJob(deps.kv, jobId, { state: 'running', message: 'Jira did not answer well; trying again' });
    await deps.push({ jobId, accountId: body.accountId }, 30 * attempts);
    return;
  }
  console.error('seed failed', jobId, e);
  await deps.kv.set(KV.seed, { ...rec, state: 'failed', attempts, error });
  await patchJob(deps.kv, jobId, { state: 'failed', error, message: error.message });
}

// ---------- stage: issues ----------

const mapKind = (p: PlannedIssue): 'epic' | 'issue' => (p.role === 'epic' ? 'epic' : 'issue');

function rowsByKind(rows: readonly SeedMapRow[], kind: string): Map<string, SeedMapRow> {
  return new Map(rows.filter((r) => r.kind === kind).map((r) => [r.sampleId, r]));
}

async function stageIssues(c: Ctx): Promise<StageResult> {
  const { deps, jira, plan } = c;
  const typeIds = c.rec.typeIds;
  const deferred = c.rec.deferred;
  const projectKey = c.rec.projectKey;
  if (!typeIds || !deferred || !projectKey) throw new SeedFailure('INTERNAL', 'The sample project was not set up. Remove it and start again.');

  if (c.rec.inflight?.stage === 'issues') {
    // an event died while a batch was being created: find out what Jira kept
    const known = new Set((await deps.repo.getSeedMap('sample')).filter((r) => r.kind === 'issue' || r.kind === 'epic').map((r) => r.sampleId));
    const byId = new Map(plan.issues.map((p) => [p.sampleId, p]));
    const rows: SeedMapRow[] = [];
    for (const f of await listProjectIssues(jira, projectKey)) {
      const p = f.sampleId ? byId.get(f.sampleId) : undefined;
      if (p && !known.has(p.sampleId)) rows.push({ sampleId: p.sampleId, kind: mapKind(p), jiraId: f.id, jiraKey: f.key });
    }
    if (rows.length) await deps.repo.putSeedMap('sample', rows);
    await save(c, {}, ['inflight']);
  }

  for (const level of [0, 1, 2] as const) {
    for (;;) {
      const rows = await deps.repo.getSeedMap('sample');
      const epics = rowsByKind(rows, 'epic');
      const issues = rowsByKind(rows, 'issue');
      const mapped = (p: PlannedIssue): SeedMapRow | undefined => (mapKind(p) === 'epic' ? epics : issues).get(p.sampleId);
      const pending = plan.issues.filter((p) => p.level === level && !mapped(p));
      if (!pending.length) break;
      if (over(c)) return 'yield';
      const batch = pending.slice(0, ISSUE_BATCH);
      const payloads = batch.map((p) => {
        const parentRow = p.parent ? (p.parent.kind === 'epic' ? epics : issues).get(p.parent.sampleId) : undefined;
        if (p.parent && !parentRow?.jiraKey) throw new SeedFailure('INTERNAL', `The parent of sample issue ${p.sampleKey} was not created.`);
        return createPayload(p, { projectKey, typeIds, deferred, ...(parentRow?.jiraKey ? { parentKey: parentRow.jiraKey } : {}), inlineProperty: c.rec.inlineProperty !== false });
      });
      await save(c, { inflight: { stage: 'issues', ids: batch.map((p) => p.sampleId) } });
      const res = await bulkCreate(jira, payloads);
      const made: SeedMapRow[] = res.created.flatMap((r) => {
        const p = batch[r.index];
        return p ? [{ sampleId: p.sampleId, kind: mapKind(p), jiraId: r.id, jiraKey: r.key }] : [];
      });
      if (made.length) await deps.repo.putSeedMap('sample', made);
      await save(c, { counts: { ...c.rec.counts, issues: (await deps.repo.getSeedMap('sample')).filter((r) => r.kind === 'issue' || r.kind === 'epic').length } }, ['inflight']);
      if (res.failed.length) {
        const f = res.failed[0];
        const p = f ? batch[f.index] : undefined;
        throw new SeedFailure('INVALID_INPUT', `Jira refused ${res.failed.length} of the sample issues${p ? `, the first being "${p.summary.slice(0, 60)}"` : ''}: ${f?.message ?? 'no reason given'}.`);
      }
      if (c.rec.inlineProperty === undefined && made[0]) {
        // the first batch tells whether the bulk create keeps issue properties; if not, the details stage puts them
        await save(c, { inlineProperty: await hasProperty(jira, made[0].jiraId) });
      }
      await beat(c, `Creating the sample issues: ${c.rec.counts.issues} of ${plan.counts.issues}`, c.rec.counts.issues);
    }
  }
  await save(c, { stage: 'details' });
  return 'next';
}

// ---------- stage: details ----------

async function stageDetails(c: Ctx): Promise<StageResult> {
  const { deps, jira, plan } = c;
  const rows = await deps.repo.getSeedMap('sample');
  const idOf = new Map<string, SeedMapRow>();
  for (const r of rows) if (r.kind === 'issue' || r.kind === 'epic') idOf.set(`${r.kind}:${r.sampleId}`, r);
  const done = new Set(rows.filter((r) => r.kind === 'done').map((r) => r.sampleId));
  const careful = new Set(c.rec.inflight?.stage === 'details' ? c.rec.inflight.ids : []);
  const pending = plan.issues.filter((p) => !done.has(p.sampleId)).sort((a, b) => Number(careful.has(b.sampleId)) - Number(careful.has(a.sampleId)));
  const issuesCreated = plan.counts.issues;
  const countsOf = (): { worklogs: number; processed: number } => {
    const wl = plan.issues.filter((p) => done.has(p.sampleId)).reduce((n, p) => n + p.worklogs.length, 0);
    return { worklogs: wl, processed: issuesCreated + wl + c.rec.counts.links };
  };

  while (pending.length) {
    if (over(c)) return 'yield';
    const chunk = pending.splice(0, DETAIL_CHUNK);
    await save(c, { inflight: { stage: 'details', ids: chunk.map((p) => p.sampleId) } });
    const result = await runPool(chunk, deps.concurrency ?? 8, (p) => finishIssue(c, p, idOf, careful.has(p.sampleId)));
    if (result.done.length) await deps.repo.putSeedMap('sample', result.done.map((p) => ({ sampleId: p.sampleId, kind: 'done', jiraId: idOf.get(`${mapKind(p)}:${p.sampleId}`)?.jiraId ?? '' })));
    for (const p of result.done) done.add(p.sampleId);
    const left = chunk.filter((p) => !done.has(p.sampleId));
    const n = countsOf();
    await save(c, { counts: { ...c.rec.counts, worklogs: n.worklogs }, ...(left.length ? { inflight: { stage: 'details' as const, ids: left.map((p) => p.sampleId) } } : {}) }, left.length ? [] : ['inflight']);
    await beat(c, `Logging the sample's work: ${n.worklogs} of ${plan.counts.worklogs} worklogs`, n.processed);
    if (result.error) throw result.error;
  }
  await save(c, { stage: 'links' });
  return 'next';
}

const sameInstant = (a: string, b: string): boolean => Date.parse(a.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')) === Date.parse(b.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));

async function finishIssue(c: Ctx, p: PlannedIssue, idOf: Map<string, SeedMapRow>, careful: boolean): Promise<void> {
  const { jira } = c;
  const row = idOf.get(`${mapKind(p)}:${p.sampleId}`);
  if (!row?.jiraId) throw new SeedFailure('INTERNAL', `Sample issue ${p.sampleKey} has no Jira issue.`);
  const id = row.jiraId;
  const existing = careful ? await readExisting(jira, id) : undefined;

  // fields the create screen did not take
  const skip = c.rec.deferred?.[p.role] ?? [];
  if (skip.length) {
    const fields: Record<string, unknown> = {};
    if (skip.includes('labels') && p.labels.length) fields.labels = p.labels;
    if (skip.includes('components') && p.components.length) fields.components = p.components.map((name) => ({ name }));
    if (skip.includes('description')) fields.description = p.description;
    if (skip.includes('parent') && p.parent) {
      const parent = idOf.get(`${p.parent.kind === 'epic' ? 'epic' : 'issue'}:${p.parent.sampleId}`);
      if (parent?.jiraKey && !(careful && existing?.parentKey === parent.jiraKey)) fields.parent = { key: parent.jiraKey };
    }
    if (Object.keys(fields).length) await editFields(jira, id, fields);
  }

  // the full dates property (intervals, or every property when the bulk create dropped them); a put is idempotent
  if (p.fullProperty || c.rec.inlineProperty === false) await putProperty(jira, id, p.fullProperty ?? p.property);

  // worklogs, skipping those an interrupted run already made
  const have = [...(existing?.worklogs ?? [])];
  for (const w of p.worklogs) {
    const at = have.findIndex((h) => h.seconds === w.seconds && sameInstant(h.started, w.started));
    if (at >= 0) {
      have.splice(at, 1);
      continue;
    }
    await addWorklog(jira, id, w);
  }

  // the status path: Done, back to To Do per reopen, then where it ends
  const path = statusPath(p);
  const from = existing ? Math.min(existing.statusChanges, path.length) : 0;
  let cat: 'new' | 'indeterminate' | 'done' = from === 0 ? 'new' : (path[from - 1] ?? 'new');
  for (const step of path.slice(from)) {
    await c.transitions.go(id, cat, step);
    cat = step;
  }
}

// ---------- stage: links ----------

async function stageLinks(c: Ctx): Promise<StageResult> {
  const { deps, jira, plan } = c;
  const rows = await deps.repo.getSeedMap('sample');
  const issues = rowsByKind(rows, 'issue');
  const done = new Set(rows.filter((r) => r.kind === 'link').map((r) => r.sampleId));
  const careful = new Set(c.rec.inflight?.stage === 'links' ? c.rec.inflight.ids : []);
  const pending = plan.links.filter((l) => !done.has(l.id));
  while (pending.length) {
    if (over(c)) return 'yield';
    const chunk = pending.splice(0, LINK_CHUNK);
    await save(c, { inflight: { stage: 'links', ids: chunk.map((l) => l.id) } });
    const result = await runPool(chunk, deps.concurrency ?? 8, async (l) => {
      const from = issues.get(l.from);
      const to = issues.get(l.to);
      if (!from?.jiraKey || !to?.jiraKey) throw new SeedFailure('INTERNAL', 'A sample link points at an issue that was not created.');
      if (careful.has(l.id) && (await readExisting(jira, from.jiraId)).linkedIds.includes(to.jiraId)) return;
      await createLink(jira, from.jiraKey, to.jiraKey);
    });
    if (result.done.length) await deps.repo.putSeedMap('sample', result.done.map((l) => ({ sampleId: l.id, kind: 'link', jiraId: issues.get(l.from)?.jiraId ?? '' })));
    for (const l of result.done) done.add(l.id);
    const left = chunk.filter((l) => !done.has(l.id));
    await save(c, { counts: { ...c.rec.counts, links: done.size }, ...(left.length ? { inflight: { stage: 'links' as const, ids: left.map((l) => l.id) } } : {}) }, left.length ? [] : ['inflight']);
    await beat(c, `Linking incidents to bugs: ${done.size} of ${plan.counts.links}`, plan.counts.issues + plan.counts.worklogs + done.size);
    if (result.error) throw result.error;
  }
  await save(c, { stage: 'sync' });
  return 'next';
}

// ---------- stage: sync ----------

async function stageSync(c: Ctx): Promise<StageResult> {
  const { deps } = c;
  const key = c.rec.projectKey as string;
  const r = await deps.startSync({ dataset: 'sample', accountId: c.rec.accountId as string, projectKeys: [key], lookbackDays: SEED_LOOKBACK_DAYS, mode: 'full' });
  await save(c, { stage: 'syncing', state: 'syncing', syncJobId: r.job.jobId });
  await beat(c, 'The sample is in Jira. Reading it back into Undertow', totalUnits(c.plan));
  return { wait: SYNC_WAIT_SECONDS };
}

async function stageSyncing(c: Ctx): Promise<StageResult> {
  const { deps } = c;
  const sync = c.rec.syncJobId ? await getJob(deps.kv, c.rec.syncJobId) : undefined;
  const started = Date.parse(c.rec.startedAt ?? deps.now());
  if (!sync) {
    await save(c, { stage: 'sync', state: 'running' });
    return 'next';
  }
  if (sync.state === 'done') {
    const now = deps.now();
    const total = totalUnits(c.plan);
    await save(c, { state: 'done', finishedAt: now, counts: { issues: c.plan.counts.issues, worklogs: c.plan.counts.worklogs, links: c.plan.counts.links } }, ['stage', 'inflight', 'error', 'syncJobId']);
    await patchJob(deps.kv, c.rec.jobId as string, { state: 'done', processed: total, total, message: `The sample project ${c.rec.projectKey} is in your Jira and read back: ${c.plan.counts.issues} issues, ${c.plan.counts.worklogs} worklogs.`, heartbeatAt: now });
    return 'finished';
  }
  if (sync.state === 'failed') {
    await save(c, { stage: 'sync' });
    throw new SeedFailure(sync.error?.code === 'FORBIDDEN' ? 'FORBIDDEN' : 'INTERNAL', `The sample project ${c.rec.projectKey} is in your Jira, but reading it back failed: ${sync.error?.message ?? 'the sync failed'} Click again to retry the reading.`);
  }
  if (Date.parse(deps.now()) - started > SYNC_GIVE_UP_MS) {
    await save(c, { stage: 'sync' });
    throw new SeedFailure('INTERNAL', 'Reading the sample back into Undertow took too long. Click again to retry.');
  }
  await beat(c, sync.message ?? 'Reading the sample back into Undertow', totalUnits(c.plan));
  return { wait: SYNC_WAIT_SECONDS };
}

export type { Job };
