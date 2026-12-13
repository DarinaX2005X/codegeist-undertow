// KVS keys (PLAN > Where data lives): small, frequently rewritten state only. Bulk data goes to Forge SQL.
// `Kv` is the port the sync, the resolvers and the case builder use, so tests run on `memoryKv()` with no Forge.
import { kvs } from '@forge/kvs';
import type { DatasetId } from '../engine/types';

export const KV = {
  settings: 'settings',
  job: (jobId: string) => `job:${jobId}`,
  syncLease: (dataset: DatasetId) => `lease:sync:${dataset}`,
  seed: 'seed',
  perm: (accountId: string, dataset: DatasetId) => `perm:${accountId}:${dataset}`,
  /** What a dataset knows about its last sync: lastSyncAt, syncVersion, scope, last job. */
  dataset: (dataset: DatasetId) => `dataset:${dataset}`,
  /** Short cache: whether Confluence answers for this viewer. */
  confluence: (accountId: string) => `conf:${accountId}`,
} as const;

export interface Kv {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds?: number): Promise<void>;
  /** Atomic create: false when the key already exists. */
  setIfAbsent<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean>;
  delete(key: string): Promise<void>;
}

function ttl(seconds?: number): { ttl: { value: number; unit: 'SECONDS' } } | undefined {
  return seconds ? { ttl: { value: Math.max(1, Math.round(seconds)), unit: 'SECONDS' } } : undefined;
}

export function forgeKv(): Kv {
  return {
    async get<T>(key: string): Promise<T | undefined> {
      return (await kvs.get<T>(key)) ?? undefined;
    },
    async set<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
      await kvs.set(key, value, ttl(ttlSeconds));
    },
    async setIfAbsent<T>(key: string, value: T, ttlSeconds?: number): Promise<boolean> {
      try {
        await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ...ttl(ttlSeconds) });
        return true;
      } catch (e) {
        const x = e as { code?: string; message?: string; responseDetails?: { status?: number } };
        if (x.responseDetails?.status === 409 || /exist/i.test(`${x.code ?? ''} ${x.message ?? ''}`)) return false;
        throw e;
      }
    },
    async delete(key: string): Promise<void> {
      await kvs.delete(key);
    },
  };
}

/** In-memory Kv for tests and for running the engine paths without Forge. TTLs are honoured against `clock()`. */
export function memoryKv(clock: () => number = Date.now): Kv & { dump(): Record<string, unknown> } {
  const store = new Map<string, { value: unknown; expires?: number }>();
  const live = (key: string): { value: unknown; expires?: number } | undefined => {
    const e = store.get(key);
    if (e && e.expires !== undefined && e.expires <= clock()) {
      store.delete(key);
      return undefined;
    }
    return e;
  };
  const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
  return {
    async get<T>(key: string) {
      return clone(live(key)?.value as T | undefined);
    },
    async set<T>(key: string, value: T, ttlSeconds?: number) {
      store.set(key, { value: clone(value), ...(ttlSeconds ? { expires: clock() + ttlSeconds * 1000 } : {}) });
    },
    async setIfAbsent<T>(key: string, value: T, ttlSeconds?: number) {
      if (live(key)) return false;
      store.set(key, { value: clone(value), ...(ttlSeconds ? { expires: clock() + ttlSeconds * 1000 } : {}) });
      return true;
    },
    async delete(key: string) {
      store.delete(key);
    },
    dump() {
      const out: Record<string, unknown> = {};
      for (const k of store.keys()) {
        const e = live(k);
        if (e) out[k] = e.value;
      }
      return out;
    },
  };
}
