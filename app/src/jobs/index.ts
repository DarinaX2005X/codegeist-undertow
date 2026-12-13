// Queue consumers and the weekly trigger. Stubs: they apply migrations (so Forge SQL exists from the first deploy)
// and log the event; the sync, seed and case builders replace the bodies in their own files.
import { Queue, type AsyncEvent } from '@forge/events';
import { applyMigrations } from '../storage/migrations';

export const QUEUES = {
  sync: 'undertow-sync',
  seed: 'undertow-seed',
  case: 'undertow-case',
} as const;

export const syncQueue = new Queue({ key: QUEUES.sync });
export const seedQueue = new Queue({ key: QUEUES.seed });
export const caseQueue = new Queue({ key: QUEUES.case });

export async function sync(event: AsyncEvent): Promise<void> {
  await applyMigrations();
  console.log('sync event (stub)', event.jobId, Object.keys(event.body ?? {}));
}

export async function seed(event: AsyncEvent): Promise<void> {
  await applyMigrations();
  console.log('seed event (stub)', event.jobId);
}

export async function caseJob(event: AsyncEvent): Promise<void> {
  await applyMigrations();
  console.log('case event (stub)', event.jobId);
}

export async function weekly(): Promise<void> {
  await applyMigrations();
  console.log('weekly trigger (stub)');
}
