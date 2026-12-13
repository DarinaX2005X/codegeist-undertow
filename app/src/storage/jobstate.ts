// Job records, the sync lease and what each dataset knows about its last sync. All small state, so all in KVS.
import type { DatasetId, Job, PeriodKey } from '../engine/types';
import { KV, type Kv } from './kvs';

const JOB_TTL_SECONDS = 14 * 24 * 3600;
export const LEASE_STALE_MS = 3 * 60_000;
const LEASE_TTL_SECONDS = 3600;

export interface JobEnvelope extends Job {
  /** Human sentence for the UI while the job runs ("Reading issues", "Continuing at 14:05"). */
  message?: string;
}

export async function createJob(kv: Kv, kind: Job['kind'], dataset: DatasetId, now: string, jobId: string): Promise<JobEnvelope> {
  const job: JobEnvelope = { jobId, kind, dataset, state: 'queued', processed: 0, startedAt: now, heartbeatAt: now };
  await kv.set(KV.job(jobId), job, JOB_TTL_SECONDS);
  return job;
}

export const getJob = (kv: Kv, jobId: string): Promise<JobEnvelope | undefined> => kv.get<JobEnvelope>(KV.job(jobId));

/** Applies a patch to the stored job (read, merge, write). Returns the new record, or undefined if the job is gone. */
export async function patchJob(kv: Kv, jobId: string, patch: Partial<JobEnvelope> & { clearError?: boolean; clearResume?: boolean }): Promise<JobEnvelope | undefined> {
  const cur = await getJob(kv, jobId);
  if (!cur) return undefined;
  const { clearError, clearResume, ...rest } = patch;
  const next: JobEnvelope = { ...cur, ...rest };
  if (clearError) delete next.error;
  if (clearResume) delete next.resumeAt;
  await kv.set(KV.job(jobId), next, JOB_TTL_SECONDS);
  return next;
}

// ---------- the lease: one sync per dataset ----------

export interface Lease {
  jobId: string;
  heartbeatAt: string;
}

export type AcquireResult = { acquired: true } | { acquired: false; holder: Lease };

/** Takes the dataset's sync lease unless a live holder has it (heartbeat within 3 minutes). A stale lease is taken over. */
export async function acquireLease(kv: Kv, dataset: DatasetId, jobId: string, now: string): Promise<AcquireResult> {
  const key = KV.syncLease(dataset);
  const mine: Lease = { jobId, heartbeatAt: now };
  if (await kv.setIfAbsent(key, mine, LEASE_TTL_SECONDS)) return { acquired: true };
  const holder = await kv.get<Lease>(key);
  if (holder && holder.jobId !== jobId && Date.parse(now) - Date.parse(holder.heartbeatAt) < LEASE_STALE_MS) return { acquired: false, holder };
  if (holder?.jobId === jobId) return { acquired: true };
  await kv.delete(key);
  if (await kv.setIfAbsent(key, mine, LEASE_TTL_SECONDS)) return { acquired: true };
  const winner = await kv.get<Lease>(key);
  return winner ? { acquired: false, holder: winner } : { acquired: false, holder: mine };
}

/** Fencing: true only while this job still holds the lease; refreshes the heartbeat. A dropped event stops quietly. */
export async function heartbeatLease(kv: Kv, dataset: DatasetId, jobId: string, now: string): Promise<boolean> {
  const key = KV.syncLease(dataset);
  const holder = await kv.get<Lease>(key);
  if (!holder || holder.jobId !== jobId) return false;
  await kv.set(key, { jobId, heartbeatAt: now } satisfies Lease, LEASE_TTL_SECONDS);
  return true;
}

export async function releaseLease(kv: Kv, dataset: DatasetId, jobId: string): Promise<void> {
  const holder = await kv.get<Lease>(KV.syncLease(dataset));
  if (holder?.jobId === jobId) await kv.delete(KV.syncLease(dataset));
}

export const getLease = (kv: Kv, dataset: DatasetId): Promise<Lease | undefined> => kv.get<Lease>(KV.syncLease(dataset));

// ---------- what a dataset knows about its sync ----------

export interface DatasetState {
  syncVersion: number;
  lastSyncAt?: string;
  lastFullSyncAt?: string;
  /** Scope the stored facts were read with. Snapshots are only valid for this scope. */
  projectKeys: string[];
  lookbackDays: number;
  /** The job most recently started, finished or not. */
  lastJobId?: string;
  /** Notes the map shows (the 5,000-issue cap). */
  notes: string[];
  /** Account the facts were read as (the weekly job impersonates it). */
  readAs?: string;
  /** Settings changed in a way that makes the stored facts out of date. */
  stale?: boolean;
  siteUrl?: string;
}

export const emptyDatasetState = (): DatasetState => ({ syncVersion: 0, projectKeys: [], lookbackDays: 365, notes: [] });

export async function loadDatasetState(kv: Kv, dataset: DatasetId): Promise<DatasetState> {
  return { ...emptyDatasetState(), ...(await kv.get<DatasetState>(KV.dataset(dataset))) };
}

export const saveDatasetState = (kv: Kv, dataset: DatasetId, state: DatasetState): Promise<void> => kv.set(KV.dataset(dataset), state);

export const SIX_HOURS_MS = 6 * 3600_000;

/** A synced dataset is stale when its last sync is older than six hours. */
export function isStale(state: DatasetState, now: string): boolean {
  return !state.lastSyncAt || Date.parse(now) - Date.parse(state.lastSyncAt) > SIX_HOURS_MS || state.stale === true;
}

export type { PeriodKey };
