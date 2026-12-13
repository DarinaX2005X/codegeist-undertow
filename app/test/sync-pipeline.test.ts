import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/events', () => ({ Queue: class { constructor(public opts: unknown) {} } }));
vi.mock('@forge/resolver', () => ({ default: class { define() { return this; } getDefinitions() { return {}; } } }));
vi.mock('@forge/sql', () => ({ migrationRunner: { enqueue: () => undefined, run: async () => [] }, sql: {} }));

import { startSync } from '../src/jobs/sync';
import { runWeekly } from '../src/jobs/weekly';
import { settingsHash } from '../src/storage/config';
import { getJob, loadDatasetState } from '../src/storage/jobstate';
import { loadSettings } from '../src/storage/settings';
import { settingsFor } from '../src/storage/config';
import { makeEnv } from './jira-testkit';
import { site, storyLogged } from './jira-fixtures';

const start = (env: Awaited<ReturnType<typeof makeEnv>>, mode: 'auto' | 'full' | 'incremental' = 'auto') =>
  startSync(env.svc.syncDeps, { dataset: 'site', accountId: 'acc-1', projectKeys: ['TIDE'], lookbackDays: 365, mode });

describe('full sync', () => {
  it('reads every issue into facts, estimates the rest, stores the maps', async () => {
    const env = await makeEnv(site());
    const { job, started } = await start(env);
    expect(started).toBe(true);
    await env.pump();
    const done = await getJob(env.kv, job.jobId);
    expect(done?.state).toBe('done');
    expect(done?.processed).toBe(9);

    const facts = await env.repo.loadFacts('site');
    expect(facts).toHaveLength(9);
    const by = Object.fromEntries(facts.map((f) => [f.key, f]));
    expect(by['TIDE-2']?.slices).toHaveLength(45);
    expect(by['TIDE-4']?.reopenedAt).toEqual(['2026-02-24T09:00:00.000Z']);
    expect(by['TIDE-7']).toMatchObject({ seeded: true, doneAt: '2026-01-30T16:00:00.000Z' });
    expect(by['TIDE-1']).toMatchObject({ areas: ['payments'], points: 5, epicKey: 'TIDE-100' });
    expect(by['TIDE-6']?.areas).toEqual(['payments']); // the incident inherits from the bug it links to

    // estimate rule: Mon–Fri 8 h a day, split between one person's parallel issues
    const hours = (k: string) => (by[k]?.slices ?? []).reduce((s, x) => s + x.seconds, 0) / 3600;
    expect(by['TIDE-3']?.slices.every((s) => s.source === 'status')).toBe(true);
    expect(hours('TIDE-3')).toBe(28);
    expect(hours('TIDE-8')).toBe(12);

    const state = await loadDatasetState(env.kv, 'site');
    expect(state).toMatchObject({ syncVersion: 1, lastSyncAt: '2026-03-06T17:30:00.000Z', projectKeys: ['TIDE'] });
    const settings = settingsFor('site', await loadSettings(env.kv));
    const map = await env.repo.getSnapshot('site', 'last-90d', settingsHash(settings));
    expect(map?.areas[0]?.area.id).toBe('payments');
    expect(map?.totals.issues).toBeGreaterThan(0);
    expect((await env.repo.getWeekly('site', 'payments')).length).toBeGreaterThan(5);
  });

  it('a second sync is incremental: only recent issues are asked for', async () => {
    const env = await makeEnv(site({ recentIds: ['10001'] }));
    await start(env);
    await env.pump();
    const first = env.jira.searches.length;
    env.clock.now = '2026-03-06T19:30:00.000Z';
    const second = await start(env);
    await env.pump();
    expect(env.jira.searches.slice(first).some((s) => /updated >= -\d+m/.test(s.jql))).toBe(true);
    expect(env.jira.searches.slice(first).some((s) => /-365d/.test(s.jql))).toBe(false);
    expect((await getJob(env.kv, second.job.jobId))?.state).toBe('done');
    expect((await env.repo.loadFacts('site')).length).toBe(9); // nothing lost or duplicated
    expect((await loadDatasetState(env.kv, 'site')).syncVersion).toBe(2);
  });

  it('a second start while one runs returns the running job and starts nothing twice', async () => {
    const env = await makeEnv(site());
    const a = await start(env);
    const b = await start(env);
    expect(b.started).toBe(false);
    expect(b.job.jobId).toBe(a.job.jobId);
    expect(env.queue).toHaveLength(1);
  });

  it('a forced 429 waits for Retry-After and resumes from the same cursor', async () => {
    const env = await makeEnv(site({ rateLimitOnSearch: { call: 1, seconds: 14 } }));
    // pages of 100 would swallow the fixture; the first search is the one that is limited
    const { job } = await start(env);
    await env.pump(1); // init, then the first page hits the 429 and the same cursor is queued again
    const waiting = await getJob(env.kv, job.jobId);
    expect(waiting?.state).toBe('waiting_rate_limit');
    expect(waiting?.resumeAt).toBe('2026-03-06T17:30:14.000Z');
    expect(waiting?.message).toBe('Jira is limiting requests, continuing at 17:30 UTC');
    const retry = env.queue[0];
    expect(retry?.delay).toBe(14);
    expect(retry?.body.queries[0]?.nextPageToken).toBeUndefined(); // the cursor did not move
    expect(retry?.body.attempt).toBe(1);
    await env.pump();
    expect((await getJob(env.kv, job.jobId))?.state).toBe('done');
    expect(await env.repo.countFacts('site')).toBe(9);
  });

  it('gives up after six limited tries with a readable reason and keeps the earlier snapshot', async () => {
    const env = await makeEnv(site());
    await start(env);
    await env.pump();
    const settings = settingsFor('site', await loadSettings(env.kv));
    const before = await env.repo.getSnapshot('site', 'last-90d', settingsHash(settings));
    env.jira.request = async () => {
      const { JiraRateLimited } = await import('../src/jira/client');
      throw new JiraRateLimited(5, 429);
    };
    const { job } = await start(env, 'full');
    await env.pump();
    const failed = await getJob(env.kv, job.jobId);
    expect(failed?.state).toBe('failed');
    expect(failed?.error?.code).toBe('RATE_LIMITED');
    expect(await env.repo.getSnapshot('site', 'last-90d', settingsHash(settings))).toEqual(before);
    // the lease is free again, so a retry can start
    expect((await start(env)).started).toBe(true);
  });

  it('drops events of a job that lost its lease (fencing)', async () => {
    const env = await makeEnv(site());
    const { job } = await start(env);
    const ev = env.queue.shift();
    await env.kv.delete('lease:sync:site');
    await env.kv.set('lease:sync:site', { jobId: 'someone-else', heartbeatAt: env.clock.now });
    if (ev) await (await import('../src/jobs/sync')).runSyncEvent(env.svc.syncDeps, ev.body);
    expect(env.queue).toHaveLength(0);
    expect(await env.repo.countFacts('site')).toBe(0);
    expect((await getJob(env.kv, job.jobId))?.state).toBe('queued');
  });

  it('a lease whose heartbeat is stale is taken over', async () => {
    const env = await makeEnv(site());
    await env.kv.set('lease:sync:site', { jobId: 'dead', heartbeatAt: '2026-03-06T17:00:00.000Z' });
    await env.kv.set('job:dead', { jobId: 'dead', kind: 'sync', dataset: 'site', state: 'running', processed: 0, startedAt: '2026-03-06T17:00:00.000Z', heartbeatAt: '2026-03-06T17:00:00.000Z' });
    const r = await start(env);
    expect(r.started).toBe(true);
  });

  it('stops at 5,000 issues and says so', async () => {
    const many = Array.from({ length: 5030 }, (_, i) => ({
      id: String(20000 + i),
      key: `TIDE-${1000 + i}`,
      fields: { summary: `Issue ${i}`, issuetype: { name: 'Story' }, status: { name: 'To Do', statusCategory: { key: 'new' } }, project: { key: 'TIDE' }, components: [{ name: 'Payments' }], labels: [], created: '2026-01-12T09:00:00.000+0000', worklog: { total: 0, worklogs: [] } },
    }));
    const env = await makeEnv({ ...site(), issues: [storyLogged, ...many] });
    await start(env);
    await env.pump(500);
    expect(await env.repo.countFacts('site')).toBe(5000);
    expect((await loadDatasetState(env.kv, 'site')).notes[0]).toMatch(/5,000 most recently updated/);
  }, 120_000);

  it('the weekly trigger starts a sync as the person who set the scope', async () => {
    const env = await makeEnv(site());
    expect((await runWeekly(env.svc.syncDeps)).site).toBe('not_configured');
    await env.kv.set('settings', { ...(await loadSettings(env.kv)), version: 2, ownerAccountId: 'acc-1', projectKeys: ['TIDE'] });
    expect((await runWeekly(env.svc.syncDeps)).site).toBe('started');
    expect(env.queue[0]?.body.accountId).toBe('acc-1');
  });
});
