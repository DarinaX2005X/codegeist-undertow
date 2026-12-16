import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/events', () => ({ Queue: class { constructor(public opts: unknown) {} } }));
vi.mock('@forge/resolver', () => ({ default: class { define() { return this; } getDefinitions() { return {}; } } }));
vi.mock('@forge/sql', () => ({ migrationRunner: { enqueue: () => undefined, run: async () => [] }, sql: {} }));

import { standardPeriodKeys } from '../src/engine';
import type { JiraClient } from '../src/jira/client';
import { SeedPause } from '../src/jira/seed/jira';
import { buildSeedPlan } from '../src/jira/seed/plan';
import { diffSampleMap, verifySeededSample } from '../src/jira/seed/verify';
import { anchorOf, loadSample, sampleSource } from '../src/sample';
import { removeSeed, runSeedEvent, seedStateOf, startSeed, readSeedRecord, type SeedDeps, type SeedEventBody } from '../src/jobs/seed-run';
import { runSyncEvent, startSync, type SyncDeps } from '../src/jobs/sync';
import { settingsFor, settingsHash } from '../src/storage/config';
import { getJob, loadDatasetState } from '../src/storage/jobstate';
import { memoryKv } from '../src/storage/kvs';
import { Repo } from '../src/storage/repo';
import { loadSettings } from '../src/storage/settings';
import type { SyncEventBody } from '../src/storage/events';
import { sqlitePort } from './jira-testkit';
import { SimJira, type SimOptions } from './seed-simjira';

const NOW = '2026-12-14T10:00:00.000Z';
const file = sampleSource();

interface Env {
  sim: SimJira;
  kv: ReturnType<typeof memoryKv>;
  repo: Repo;
  deps: SeedDeps;
  seedQ: { body: SeedEventBody; delay?: number }[];
  syncQ: SyncEventBody[];
  sleeps: number[];
  /** Makes the consumer's client throw after the nth write was applied (an interruption that loses the answer). */
  crashAfterWrites(n: number): void;
  pump(limit?: number): Promise<number>;
}

function makeEnv(opts: SimOptions = {}, config: { concurrency?: number; eventBudgetMs?: number } = {}): Env {
  const sim = new SimJira(opts);
  const kv = memoryKv(() => Date.parse(NOW));
  const repo = new Repo(sqlitePort());
  const seedQ: Env['seedQ'] = [];
  const syncQ: SyncEventBody[] = [];
  const sleeps: number[] = [];
  let ids = 0;
  let crashAt: number | undefined;
  let writes = 0;
  const consumerClient: JiraClient = {
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) {
      const isWrite = method !== 'GET' && !/\/search\/|bulkfetch/.test(path);
      const r = await sim.request<T>(method, path, body);
      if (isWrite && crashAt !== undefined && ++writes === crashAt) {
        crashAt = undefined;
        throw new Error('connection reset after the write');
      }
      return r;
    },
  };
  const syncDeps: SyncDeps = {
    kv,
    repo,
    jira: () => sim,
    push: async (b) => {
      syncQ.push(JSON.parse(JSON.stringify(b)) as SyncEventBody);
    },
    now: () => NOW,
    newId: () => `id-${++ids}`,
    migrate: async () => undefined,
  };
  const deps: SeedDeps = {
    kv,
    repo,
    file,
    jira: () => consumerClient,
    push: async (body, delay) => {
      seedQ.push({ body: JSON.parse(JSON.stringify(body)) as SeedEventBody, ...(delay ? { delay } : {}) });
    },
    startSync: (o) => startSync(syncDeps, o),
    now: () => NOW,
    newId: () => `id-${++ids}`,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    migrate: async () => undefined,
    ...config,
  };
  return {
    sim,
    kv,
    repo,
    deps,
    seedQ,
    syncQ,
    sleeps,
    crashAfterWrites(n) {
      crashAt = n;
      writes = 0;
    },
    async pump(limit = 400) {
      let n = 0;
      while ((syncQ.length || seedQ.length) && n < limit) {
        const s = syncQ.shift();
        if (s) await runSyncEvent(syncDeps, s);
        else {
          const e = seedQ.shift();
          if (e) await runSeedEvent(deps, e.body);
        }
        n++;
      }
      return n;
    },
  };
}

const click = (e: Env) => startSeed(e.deps, e.sim, 'acc-judge');

/** Everything the sample project must hold once the seeder is done, whatever happened on the way. */
async function expectComplete(e: Env, projectKey = 'TIDE', loose = false): Promise<void> {
  const anchor = anchorOf(NOW);
  const plan = buildSeedPlan(file, { anchor, utcOffsetMinutes: 0 });
  const issues = e.sim.issues.filter((i) => i.project === projectKey);
  expect(issues).toHaveLength(plan.counts.issues);
  expect(new Set(issues.map((i) => (i.props['undertow.seed'] as { sampleId: string }).sampleId)).size).toBe(plan.counts.issues); // none twice
  expect(issues.reduce((n, i) => n + i.worklogs.length, 0)).toBe(plan.counts.worklogs);
  expect(issues.reduce((n, i) => n + i.links.length, 0)).toBe(plan.counts.links * 2);
  const byId = new Map(issues.map((i) => [(i.props['undertow.seed'] as { sampleId: string }).sampleId, i]));
  for (const p of plan.issues) {
    const i = byId.get(p.sampleId);
    expect(i?.worklogs.length, p.sampleKey).toBe(p.worklogs.length);
    expect(i?.cat, p.sampleKey).toBe(p.finalStatus === 'done' ? 'done' : p.finalStatus === 'active' ? 'indeterminate' : 'new');
    expect(i?.statusChanges, p.sampleKey).toBe(p.finalStatus === 'done' ? 1 + 2 * p.reopens : p.finalStatus === 'active' ? 1 : 0);
  }
  const rec = await readSeedRecord(e.kv);
  expect(rec).toMatchObject({ state: 'done', projectKey });
  const job = await getJob(e.kv, rec?.jobId ?? '');
  expect(job?.state).toBe('done');
  expect(job?.processed).toBe(job?.total);

  // read back through the real adapter and sync: facts and maps equal the bundled sample
  const state = await loadDatasetState(e.kv, 'sample');
  expect(state.lastSyncAt).toBeTruthy();
  const facts = await e.repo.loadFacts('sample');
  const bundled = new Map(loadSample(anchor).map((f) => [f.key, f]));
  const map = await e.repo.getSeedMap('sample', 'issue');
  const keyOf = new Map(file.issues.map((i) => [i.id, i.key]));
  let compared = 0;
  for (const row of map) {
    const want = bundled.get(keyOf.get(row.sampleId) ?? '');
    const got = facts.find((f) => f.key === row.jiraKey);
    expect(got, row.sampleId).toBeTruthy();
    if (!want || !got) continue;
    expect(got.createdAt.slice(0, 19)).toBe(want.createdAt.slice(0, 19)); // SQL keeps whole seconds
    expect(got.doneAt?.slice(0, 19)).toBe(want.doneAt?.slice(0, 19));
    expect(got.reopenedAt.map((d) => d.slice(0, 19))).toEqual(want.reopenedAt.map((d) => d.slice(0, 19)));
    expect(got.components).toEqual(want.components);
    expect(got.labels).toEqual(want.labels);
    expect(got.summary).toBe(want.summary);
    expect(got.slices.reduce((n, s) => n + s.seconds, 0), want.key).toBe(want.slices.reduce((n, s) => n + s.seconds, 0));
    if (want.typeName !== 'Sub-task') expect(got.kind, want.key).toBe(want.kind);
    compared++;
  }
  expect(compared).toBe(file.issues.length);

  const hash = settingsHash(settingsFor('sample', await loadSettings(e.kv)));
  for (const key of standardPeriodKeys(NOW)) {
    const m = await e.repo.getSnapshot('sample', key, hash);
    expect(m, key).toBeTruthy();
    if (m) expect(diffSampleMap(m, anchor, 20, loose), key).toEqual([]);
  }
  expect(await verifySeededSample(e.kv, e.repo, NOW)).toMatch(/equal the bundled sample/);
}

describe('seeding the sample project', () => {
  it('creates TIDE with the whole sample and syncs it into a map equal to the bundled one', async () => {
    const e = makeEnv();
    const t0 = Date.now();
    const state = await click(e);
    expect(state.projectKey).toBe('TIDE');
    expect(e.sim.components).toHaveLength(9);
    expect(e.seedQ).toHaveLength(1);
    await e.pump();
    expect(Date.now() - t0).toBeLessThan(60_000);
    await expectComplete(e);
    expect(await seedStateOf(e.deps)).toMatchObject({ projectKey: 'TIDE', counts: { issues: 467, worklogs: 1761, links: 35 } });
  }, 120_000);

  it('a second click while it runs, and one after it is done, do nothing twice', async () => {
    const e = makeEnv();
    await click(e);
    const again = await click(e);
    expect(again.projectKey).toBe('TIDE');
    expect(e.seedQ).toHaveLength(1);
    expect([...e.sim.projects.keys()]).toEqual(['TIDE']);
    await e.pump();
    const writes = e.sim.writes.length;
    await click(e);
    expect(e.sim.writes.length).toBe(writes);
    expect(e.seedQ).toHaveLength(0);
    await expectComplete(e);
  }, 120_000);

  // interruptions that lose the answer of a write that had been applied: the bulk create, the middle of the details, the links
  for (const n of [1, 2, 6, 300, 1500, 2700]) {
    it(`resumes after a connection lost right after write ${n} without doing anything twice`, async () => {
      const e = makeEnv();
      await click(e);
      e.crashAfterWrites(n);
      await e.pump();
      await expectComplete(e);
    }, 120_000);
  }

  it('resumes by itself after a failed run when the person clicks again', async () => {
    const e = makeEnv();
    await click(e);
    // a refusal that is not worth retrying: the run ends as failed, keeps what it did, and the next click finishes it
    const real = e.deps.jira;
    let refuse = true;
    e.deps.jira = (a) => {
      const c = real(a);
      return {
        async request<T>(m: 'GET' | 'POST' | 'PUT' | 'DELETE', p: string, b?: unknown) {
          if (refuse && /worklog\?/.test(p) && m === 'POST') return { status: 403, ok: false, data: { errorMessages: ['no'] } as unknown as T };
          return c.request<T>(m, p, b);
        },
      };
    };
    await e.pump();
    const failed = await readSeedRecord(e.kv);
    expect(failed?.state).toBe('failed');
    expect((await seedStateOf(e.deps)).job?.state).toBe('failed');
    refuse = false;
    await click(e);
    await e.pump();
    await expectComplete(e);
  }, 120_000);

  it('waits out a short Retry-After inside the event and pauses on a long one, continuing from the same place', async () => {
    const short = makeEnv();
    await click(short);
    short.sim.limitAtWrite = { n: 40, seconds: 3 };
    await short.pump();
    expect(short.sleeps.some((ms) => ms >= 3000)).toBe(true);
    await expectComplete(short);

    const long = makeEnv();
    await click(long);
    long.sim.limitAtWrite = { n: 40, seconds: 600 };
    await long.pump(1);
    const waiting = (await seedStateOf(long.deps)).job;
    expect(waiting?.state).toBe('waiting_rate_limit');
    expect(waiting?.message).toMatch(/continuing at/);
    expect(long.seedQ.at(-1)?.delay).toBe(600);
    await long.pump();
    await expectComplete(long);
    void SeedPause;
  }, 120_000);

  it('takes the next free key when TIDE is taken, and again after the sample was removed', async () => {
    const e = makeEnv({ takenKeys: ['TIDE'] });
    expect((await click(e)).projectKey).toBe('TIDE2');
    await e.pump();
    await expectComplete(e, 'TIDE2');

    await removeSeed(e.deps, e.sim);
    expect(e.sim.projects.get('TIDE2')?.deleted).toBe(true);
    const removed = await seedStateOf(e.deps);
    expect(removed.projectKey).toBeUndefined();
    expect(removed.counts).toEqual({ issues: 0, worklogs: 0, links: 0 });
    expect(await e.repo.countFacts('sample')).toBe(0);
    expect(await e.repo.getSeedMap('sample')).toEqual([]);
    expect((await loadDatasetState(e.kv, 'sample')).lastSyncAt).toBeUndefined();

    // a re-seed works: the trashed project still holds its key, so the next one is used
    expect((await click(e)).projectKey).toBe('TIDE3');
    await e.pump();
    await expectComplete(e, 'TIDE3');
  }, 180_000);

  it('does not remove a sample that is still being put into Jira', async () => {
    const e = makeEnv();
    await click(e);
    await expect(removeSeed(e.deps, e.sim)).rejects.toThrow(/still being put/);
    expect(e.sim.projects.get('TIDE')?.deleted).toBe(false);
  });

  it('puts the properties itself when the bulk create drops them', async () => {
    const e = makeEnv({ dropBulkProperties: true });
    await click(e);
    await e.pump();
    await expectComplete(e);
  }, 120_000);

  it('sets labels, components and parents by edit when the create screen hides them', async () => {
    const e = makeEnv({ hiddenFields: ['labels', 'components', 'parent'] });
    await click(e);
    await e.pump();
    await expectComplete(e);
  }, 120_000);

  it('gives the same map, to within the estimate window moving by the offset, on a site in another time zone', async () => {
    const e = makeEnv({ timeZone: 'Europe/Berlin' });
    await click(e);
    await e.pump();
    await expectComplete(e, 'TIDE', true);
  }, 120_000);

  it('works in small events when the budget is spent often', async () => {
    const e = makeEnv({}, { eventBudgetMs: -1 });
    await click(e);
    const events = await e.pump(5000);
    expect(events).toBeGreaterThan(20);
    await expectComplete(e);
  }, 180_000);
});
