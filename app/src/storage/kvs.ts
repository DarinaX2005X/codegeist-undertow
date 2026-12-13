// KVS keys (PLAN > Where data lives): small, frequently rewritten state only. Bulk data goes to Forge SQL.
import type { DatasetId } from '../engine/types';

export const KV = {
  settings: 'settings',
  job: (jobId: string) => `job:${jobId}`,
  syncLease: (dataset: DatasetId) => `lease:sync:${dataset}`,
  seed: 'seed',
  perm: (accountId: string, dataset: DatasetId) => `perm:${accountId}:${dataset}`,
} as const;
