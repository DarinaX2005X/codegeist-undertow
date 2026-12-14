// Test kit for the Jira adapter, the sync and the resolvers: the real SQL on an in-memory database (the schema is
// derived from migrations.ts), a Jira that answers from hand-written REST JSON, and a queue that can be pumped.
import { DatabaseSync } from 'node:sqlite';
import { JiraRateLimited, type JiraClient, type JiraResult } from '../src/jira/client';
import type { JiraIssue, JiraWorklog } from '../src/jira/types';
import { MIGRATIONS } from '../src/storage/migrations';
import { memoryKv } from '../src/storage/kvs';
import { createJob } from '../src/storage/jobstate';
import { Repo } from '../src/storage/repo';
import type { SqlPort } from '../src/storage/sql';
import type { SyncDeps } from '../src/jobs/sync';
import type { SyncEventBody } from '../src/storage/events';
import { buildRoutes } from '../src/resolvers';
import type { Services } from '../src/resolvers/services';
import type { CaseEventBody } from '../src/storage/events';

export function sqlitePort(): SqlPort {
  const db = new DatabaseSync(':memory:');
  for (const [, ddl] of MIGRATIONS) {
    const sqlite = ddl
      .split('\n')
      .filter((l) => !/^\s*KEY\s/.test(l))
      .join('\n')
      .replace(/,\s*\)/g, ')')
      .replace(/\bLONGTEXT\b|\bDATETIME\b|\bDATE\b|\bJSON\b|\bVARCHAR\(\d+\)/g, 'TEXT')
      .replace(/\bBOOLEAN\b|\bINT\b/g, 'INTEGER')
      .replace(/\bDOUBLE\b/g, 'REAL');
    db.exec(sqlite);
  }
  return {
    async select<T>(q: string, params: readonly unknown[] = []): Promise<T[]> {
      return db.prepare(q).all(...(params as never[])) as unknown as T[];
    },
    async exec(q: string, params: readonly unknown[] = []): Promise<number> {
      return Number(db.prepare(q).run(...(params as never[])).changes);
    },
  };
}

// ---------- a Jira that answers from recorded-style JSON ----------

export interface FakeSite {
  issues: JiraIssue[];
  /** Full worklog lists by issue id, for the overflow endpoint. */
  worklogs?: Record<string, JiraWorklog[]>;
  /** Changelog histories by issue id, in the bulkfetch shape. */
  changelogs?: Record<string, { id?: string; created: string; items: Record<string, string | null>[] }[]>;
  /** Issue ids that ever left a done status (what `status CHANGED FROM` finds). */
  reopenedIds?: string[];
  /** Ids an incremental sync's `updated >=` window returns. */
  recentIds?: string[];
  timeZone?: string;
  /** Throws a 429 (Retry-After seconds) on the nth search call, 1-based. */
  rateLimitOnSearch?: { call: number; seconds: number };
}

export interface FakeJira extends JiraClient {
  calls: { method: string; path: string; body?: unknown }[];
  searches: { jql: string; token?: string }[];
}

const STATUSES = [
  { id: '1', name: 'To Do', statusCategory: { key: 'new' } },
  { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } },
  { id: '10001', name: 'Done', statusCategory: { key: 'done' } },
];

export function fakeJira(site: FakeSite): FakeJira {
  const calls: FakeJira['calls'] = [];
  const searches: FakeJira['searches'] = [];
  let searchCount = 0;
  const res = <T>(data: T, status = 200): JiraResult<T> => ({ status, ok: status < 300, data });
  const client: FakeJira = {
    calls,
    searches,
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>> {
      calls.push({ method, path, body });
      const b = (body ?? {}) as Record<string, unknown>;
      const out = (v: unknown, status = 200): JiraResult<T> => res(v, status) as JiraResult<T>;
      if (path === '/rest/api/3/serverInfo') return out({ baseUrl: 'https://acme.atlassian.net' });
      if (path === '/rest/api/3/myself') return out({ accountId: 'acc-1', timeZone: site.timeZone ?? 'UTC' });
      if (path === '/rest/api/3/status') return out(STATUSES);
      if (path === '/rest/api/3/field')
        return out([
          { id: 'customfield_10016', name: 'Story point estimate', custom: true },
          { id: 'customfield_10014', name: 'Epic Link', custom: true, schema: { custom: 'com.pyxis.greenhopper.jira:gh-epic-link' } },
        ]);
      if (path.startsWith('/rest/api/3/project/')) return out({ issueTypes: [{ name: 'Story' }, { name: 'Bug' }, { name: 'Epic' }] });
      if (path === '/rest/api/3/search/approximate-count') return out({ count: site.issues.length });
      if (path === '/rest/api/3/search/jql') {
        const jql = String(b.jql);
        if (/CHANGED FROM/.test(jql)) {
          const ids = (/id in \(([^)]*)\)/.exec(jql)?.[1] ?? '').split(',');
          return out({ issues: site.issues.filter((i) => ids.includes(i.id) && site.reopenedIds?.includes(i.id)).map((i) => ({ id: i.id, key: i.key, fields: {} })) });
        }
        searchCount++;
        searches.push({ jql, token: b.nextPageToken as string | undefined });
        if (site.rateLimitOnSearch && searchCount === site.rateLimitOnSearch.call) throw new JiraRateLimited(site.rateLimitOnSearch.seconds, 429);
        let pool = site.issues;
        if (/^key in \(/.test(jql)) {
          const keys = (/key in \(([^)]*)\)/.exec(jql)?.[1] ?? '').split(',');
          pool = site.issues.filter((i) => keys.includes(i.key));
        } else if (/updated >= -\d+m/.test(jql)) pool = site.issues.filter((i) => site.recentIds?.includes(i.id));
        if (/ORDER BY updated DESC/.test(jql) || /ORDER BY created ASC/.test(jql)) {
          const f = (i: JiraIssue): string => String((i.fields as Record<string, unknown>).updated ?? i.fields.created);
          pool = [...pool].sort((a, c) => (/created ASC/.test(jql) ? (String(a.fields.created) < String(c.fields.created) ? -1 : 1) : f(a) < f(c) ? 1 : -1));
        }
        const size = Number(b.maxResults ?? 50);
        const start = Number(b.nextPageToken ?? 0);
        const page = pool.slice(start, start + size);
        return out({ issues: page, ...(start + size < pool.length ? { nextPageToken: String(start + size) } : {}) });
      }
      const wl = /^\/rest\/api\/3\/issue\/(\d+)\/worklog/.exec(path);
      if (wl) {
        const all = site.worklogs?.[wl[1] ?? ''] ?? [];
        return out({ worklogs: all, total: all.length });
      }
      if (path === '/rest/api/3/changelog/bulkfetch') {
        const ids = (b.issueIdsOrKeys as string[]) ?? [];
        return out({ issueChangeLogs: ids.map((id) => ({ issueId: id, changeHistories: site.changelogs?.[id] ?? [] })) });
      }
      return out({ errorMessages: [`unexpected ${method} ${path}`] }, 404);
    },
  };
  return client;
}

// ---------- the whole backend, in memory ----------

export interface TestEnv {
  svc: Services;
  kv: ReturnType<typeof memoryKv>;
  repo: Repo;
  jira: FakeJira;
  /** Events pushed to the sync queue, with the delay each was pushed with. */
  queue: { body: SyncEventBody; delay?: number }[];
  caseEvents: CaseEventBody[];
  clock: { now: string };
  /** Runs queued sync events until the queue is empty (delays are recorded, not waited for). Returns events handled. */
  pump(limit?: number): Promise<number>;
  routes: ReturnType<typeof buildRoutes>;
}

export async function makeEnv(site: FakeSite, now = '2026-03-06T17:30:00.000Z'): Promise<TestEnv> {
  const { runSyncEvent } = await import('../src/jobs/sync');
  const kv = memoryKv(() => Date.parse(env.clock.now));
  const repo = new Repo(sqlitePort());
  const jira = fakeJira(site);
  const queue: TestEnv['queue'] = [];
  const caseEvents: CaseEventBody[] = [];
  let n = 0;
  const syncDeps: SyncDeps = {
    kv,
    repo,
    jira: () => jira,
    push: async (body, delay) => {
      queue.push({ body: JSON.parse(JSON.stringify(body)) as SyncEventBody, ...(delay ? { delay } : {}) });
    },
    now: () => env.clock.now,
    newId: () => `id-${++n}`,
    migrate: async () => undefined,
  };
  const svc: Services = {
    kv,
    repo,
    now: () => env.clock.now,
    newId: syncDeps.newId,
    migrate: async () => undefined,
    jira: () => jira,
    confluence: () => ({
      request: async <T>(_m: string, path: string) => {
        if (path.startsWith('/wiki/rest/api/space/')) {
          const key = /space\/(\w+)/.exec(path)?.[1];
          return { status: 200, ok: true, data: { operations: key === 'RO' ? [{ operation: 'read', targetType: 'space' }] : [{ operation: 'create', targetType: 'page' }] } as unknown as T };
        }
        return { status: 200, ok: true, data: { results: [{ id: '9', key: 'ENG', name: 'Engineering' }, { id: '10', key: 'RO', name: 'Read only' }] } as unknown as T };
      },
    }),
    syncDeps,
    pushCase: async (b) => {
      caseEvents.push(b);
    },
    retryCase: async (o) => {
      const row = await repo.getCase(o.caseId);
      if (row?.state === 'done' && row.pageId) {
        const e = new Error('Nothing is left to retry: the case is complete.');
        e.name = 'CaseStepError';
        throw e;
      }
      const jobId = `retry-${++n}`;
      await createJob(kv, 'case', row?.dataset ?? 'site', env.clock.now, jobId);
      caseEvents.push({ jobId, caseId: o.caseId, dataset: row?.dataset ?? 'site', accountId: o.accountId, epicProjectKey: o.epicProjectKey ?? '', ...(o.spaceId ? { spaceId: o.spaceId } : {}) });
      return { jobId, caseId: o.caseId };
    },
  };
  const env: TestEnv = {
    svc,
    kv,
    repo,
    jira,
    queue,
    caseEvents,
    clock: { now },
    routes: buildRoutes(() => svc),
    async pump(limit = 200) {
      let handled = 0;
      while (queue.length && handled < limit) {
        const ev = queue.shift();
        if (!ev) break;
        await runSyncEvent(syncDeps, ev.body);
        handled++;
      }
      return handled;
    },
  };
  return env;
}
