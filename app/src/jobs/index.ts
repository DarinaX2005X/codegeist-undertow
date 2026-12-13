// Queue consumers and the weekly trigger. sync and weekly are real (jobs/sync.ts, jobs/weekly.ts); seed and caseJob
// are stubs that apply migrations and log until the seed and case builders replace them in their own files.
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

export { sync } from './sync';
export { weekly } from './weekly';

export async function seed(event: AsyncEvent): Promise<void> {
  await applyMigrations();
  console.log('seed event (stub)', event.jobId);
}

export async function caseJob(event: AsyncEvent): Promise<void> {
  await applyMigrations();
  console.log('case event (stub)', event.jobId);
}
