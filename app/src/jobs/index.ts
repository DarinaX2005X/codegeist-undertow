// Queue consumers and the weekly trigger. sync, weekly and caseJob are real (jobs/sync.ts, jobs/weekly.ts,
// jobs/case.ts); seed is a stub that applies migrations and logs until the seed builder replaces it.
import { Queue } from '@forge/events';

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

export { seed } from './seed';

export { caseJob, retryStoppedCase } from './case';
