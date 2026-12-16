import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/events', () => ({ Queue: class { constructor(public opts: unknown) {} } }));
vi.mock('@forge/resolver', () => ({ default: class { define() { return this; } getDefinitions() { return {}; } } }));
vi.mock('@forge/sql', () => ({ migrationRunner: { enqueue: () => undefined, run: async () => [] }, sql: {} }));

import type { ApiResponse } from '../src/api/contract';
import { makeEnv, type TestEnv } from './jira-testkit';
import { site } from './jira-fixtures';

const ctx = { accountId: 'acc-1' };
type Any = ApiResponse<any>;
const call = (env: TestEnv, name: string, payload?: unknown): Promise<Any> => (env.routes as unknown as Record<string, (p: unknown, c: unknown) => Promise<Any>>)[name]!(payload, ctx);
const data = async (env: TestEnv, name: string, payload?: unknown) => {
  const r = await call(env, name, payload);
  if (!r.ok) throw new Error(`${name}: ${r.error.code} ${r.error.message}`);
  return r.data;
};

/** The viewer's Jira: projects, permissions. */
function withPermissions(env: TestEnv, deny: string[] = [], denyCreate: string[] = [], admin = true) {
  const inner = env.jira.request.bind(env.jira);
  env.svc.jira = () => ({
    request: async <T,>(m: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown) => {
      const perm = /mypermissions\?projectKey=(\w+)&permissions=BROWSE_PROJECTS/.exec(path);
      if (perm) {
        const p = perm[1]!;
        return { status: 200, ok: true, data: { permissions: { BROWSE_PROJECTS: { havePermission: !deny.includes(p) }, CREATE_ISSUES: { havePermission: !deny.includes(p) && !denyCreate.includes(p) } } } as unknown as T };
      }
      if (path.includes('permissions=ADMINISTER')) return { status: 200, ok: true, data: { permissions: { ADMINISTER: { havePermission: admin } } } as unknown as T };
      if (path.startsWith('/rest/api/3/project/search')) return { status: 200, ok: true, data: { values: [{ key: 'TIDE', name: 'Tide' }, { key: 'UT1', name: 'Probe' }], isLast: true } as unknown as T };
      return inner<T>(m, path, body);
    },
  });
}

describe('UI API on the bundled sample, with no Jira data', () => {
  it('answers every call that needs no site', async () => {
    const env = await makeEnv(site());
    withPermissions(env);
    const overview = await data(env, 'getOverview');
    expect(overview.datasets.sample.source).toBe('bundled');
    expect(overview.datasets.site.configured).toBe(false);
    expect(overview.isJiraAdmin).toBe(true);
    expect(overview.confluenceConnected).toBe(true);

    const map = await data(env, 'getMap', { dataset: 'sample', period: 'last-90d' });
    expect(map.dataset).toBe('sample');
    expect(map.areas.length).toBeGreaterThanOrEqual(7);
    expect(map.stale).toBe(false);
    const worst = map.areas[0];

    const area = await data(env, 'getArea', { dataset: 'sample', period: 'last-90d', areaId: worst.area.id });
    expect(area.leak.hours).toBe(worst.leak.hours);
    expect(area.leak.receipts.reduce((s: number, r: { contribution: number }) => s + r.contribution, 0)).toBeCloseTo(area.leak.hours, 1);

    const cases = await data(env, 'listCases', { dataset: 'sample' });
    expect(cases.map((c: { verdict: { state: string } }) => c.verdict.state).sort()).toEqual(['not_clear', 'not_clear']);
    expect((await data(env, 'getCase', { caseId: cases[0].caseId })).caseId).toBe(cases[0].caseId);

    const plan = await data(env, 'previewCase', { dataset: 'sample', period: 'last-90d', areaId: worst.area.id });
    expect(plan.paybackWeeks).not.toBeNull();
    expect(plan.stories.length).toBeGreaterThan(0);

    const dev = await data(env, 'getDevActivity', { dataset: 'sample', areaId: worst.area.id });
    expect(dev.available).toBe(false);
    expect(await data(env, 'listProjects')).toHaveLength(2);
    expect((await data(env, 'listSpaces'))[0].key).toBe('ENG');
    expect((await data(env, 'getSeed')).counts.issues).toBe(0);
    expect((await call(env, 'getIssueContext', { issueKey: 'TIDE-1' })) as Any).toMatchObject({ ok: true });
  });

  it('refuses what cannot work on the bundled sample, in words', async () => {
    const env = await makeEnv(site());
    withPermissions(env);
    const map = await data(env, 'getMap', { dataset: 'sample', period: 'last-90d' });
    const plan = await data(env, 'previewCase', { dataset: 'sample', period: 'last-90d', areaId: map.areas[0].area.id });
    const r = await call(env, 'buildCase', { plan, epicProjectKey: 'TIDE' });
    expect(r).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(r.ok === false && r.error.message).toMatch(/Put the sample into your Jira first/);
    expect(await call(env, 'getArea', { dataset: 'sample', period: 'last-90d', areaId: 'nope' })).toMatchObject({ ok: false, error: { code: 'AREA_NOT_FOUND' } });
    expect(await call(env, 'getMap', { dataset: 'moon', period: 'last-90d' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await call(env, 'getMap', { dataset: 'sample', period: 'next-week' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await call(env, 'seedSample')).toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
    expect(await call(env, 'getMap', { dataset: 'site', period: 'last-90d' })).toMatchObject({ ok: false, error: { code: 'NOT_CONFIGURED' } });
    expect(await (env.routes.getOverview as (p: unknown, c: unknown) => Promise<Any>)(undefined, {})).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });
});

describe('settings', () => {
  it('saves with a version, rejects a stale one, starts a sync when the scope changes', async () => {
    const env = await makeEnv(site());
    withPermissions(env);
    const first = await data(env, 'saveSettings', { patch: { projectKeys: ['tide'], hourlyRate: 90, currency: 'eur' }, expectedVersion: 1 });
    expect(first).toMatchObject({ version: 2, projectKeys: ['TIDE'], hourlyRate: 90, currency: 'EUR', ownerAccountId: 'acc-1' });
    expect(env.queue).toHaveLength(1); // the scope changed: a full sync was queued
    const stale = await call(env, 'saveSettings', { patch: { lookbackDays: 90 }, expectedVersion: 1 });
    expect(stale).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT', current: { version: 2 } } });
    expect(await call(env, 'saveSettings', { patch: { lookbackDays: 5 }, expectedVersion: 2 })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await call(env, 'saveSettings', { patch: { projectKeys: ['SECRET'] }, expectedVersion: 2 })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });
});

describe('UI API after a sync of the site', () => {
  const searchStories = [1, 2, 3].map((n) => ({
    id: String(30000 + n),
    key: `TIDE-${300 + n}`,
    fields: {
      summary: `Search filter ${n}`,
      issuetype: { name: 'Story' },
      status: { name: 'Done', statusCategory: { key: 'done' } },
      project: { key: 'TIDE' },
      components: [{ name: 'Search' }],
      labels: [],
      created: '2026-01-05T09:00:00.000+0000',
      resolutiondate: '2026-02-10T09:00:00.000+0000',
      worklog: { total: 1, worklogs: [{ id: `sw${n}`, started: '2026-02-05T09:00:00.000+0000', timeSpentSeconds: 40 * 3600, author: { accountId: 'acc-2' } }] },
    },
  }));
  async function synced() {
    const base = site();
    const env = await makeEnv({ ...base, issues: [...base.issues, ...searchStories] });
    withPermissions(env);
    await data(env, 'saveSettings', { patch: { projectKeys: ['TIDE'] }, expectedVersion: 1 });
    const job = await data(env, 'startSync', { dataset: 'site' }); // already running: the same job comes back
    await env.pump();
    return { env, job };
  }

  it('keeps synced content, settings, jobs and writes private even if a coworker has browse rights', async () => {
    const { env, job } = await synced();
    const plan = await data(env, 'previewCase', { dataset: 'site', period: 'last-90d', areaId: 'payments' });
    const { caseId } = await data(env, 'buildCase', { plan, epicProjectKey: 'TIDE', withPage: false, spaceId: '9' });
    expect((await data(env, 'getCase', { caseId })).epicOnly).toBe(true);
    expect(env.caseEvents[0]).not.toHaveProperty('spaceId');
    const other = { accountId: 'acc-2' };
    const { routes } = env;
    const denied = { ok: false, error: { code: 'FORBIDDEN' } };
    expect(await routes.getMap({dataset:'site', period:'last-90d'}, other)).toMatchObject(denied);
    expect(await routes.getIssueContext({issueKey:'TIDE-2'}, other)).toMatchObject(denied);
    expect(await routes.getCase({ caseId }, other)).toMatchObject(denied);
    expect(await routes.listCases({ dataset: 'site' }, other)).toMatchObject(denied);
    expect(await routes.markReworkDone({ caseId }, other)).toMatchObject(denied);
    expect(await routes.getJob({ jobId: job.jobId }, other)).toMatchObject(denied);
    expect(await routes.startSync({ dataset: 'site' }, other)).toMatchObject(denied);
    expect(await routes.saveSettings({ patch: { projectKeys: ['TIDE'] }, expectedVersion: 2 }, other)).toMatchObject(denied);
    expect(await routes.getOverview(undefined, other)).toMatchObject({ ok: true, data: { settings: { projectKeys: [] }, datasets: { site: { configured: false } } } });
    expect((await routes.getMap({dataset:'sample', period:'last-90d'}, other)).ok).toBe(true);
  });

  it('accepts only the signed-in author’s staged note, exactly once, without an editable payload', async () => {
    const { env } = await synced();
    const token = 'note-1';
    await env.kv.set('note-draft:' + token, { noteId: token, authorId: 'acc-1', dataset: 'site', note: 'Waiting on a refund', areaId: 'payments', hours: 1, source: 'rovo', createdAt: env.clock.now }, 1800);
    const other = { accountId: 'acc-2' };
    expect(await env.routes.getNoteDraft({ token }, other)).toMatchObject({ ok: false });
    expect(await env.routes.saveDebtNote({ token }, other)).toMatchObject({ ok: false });
    expect(await data(env, 'getNoteDraft', { token })).toMatchObject({ note: 'Waiting on a refund' });
    expect(await env.repo.listDebtNotes('site')).toHaveLength(0);
    await data(env, 'saveDebtNote', { token, hours: 1000 });
    await data(env, 'saveDebtNote', { token });
    expect(await env.repo.listDebtNotes('site')).toMatchObject([{ authorId: 'acc-1', hours: 1 }]);
    env.clock.now = '2026-03-06T18:30:01.000Z';
    expect(await call(env, 'saveDebtNote', { token })).toMatchObject({ ok: false });
  });

  it('serves the map, an area with receipts, a custom period, jobs and the overview', async () => {
    const { env, job } = await synced();
    expect((await data(env, 'getJob', { jobId: job.jobId })).state).toBe('done');
    const overview = await data(env, 'getOverview');
    expect(overview.datasets.site).toMatchObject({ configured: true, lastSyncAt: '2026-03-06T17:30:00.000Z' });
    const map = await data(env, 'getMap', { dataset: 'site', period: 'last-90d' });
    expect(map.areas.some((a: { area: { id: string } }) => a.area.id === 'payments')).toBe(true);
    const area = await data(env, 'getArea', { dataset: 'site', period: 'last-90d', areaId: 'payments' });
    expect(area.leak.receipts.every((r: { issueKey: string }) => /^TIDE-\d+$/.test(r.issueKey))).toBe(true);
    const custom = await data(env, 'getMap', { dataset: 'site', period: 'custom:2026-02-01_2026-02-28' });
    expect(custom.period.key).toBe('custom:2026-02-01_2026-02-28');
    expect(await env.repo.getSnapshot('site', 'custom:2026-02-01_2026-02-28', (await import('../src/storage/config')).settingsHash((await import('../src/storage/config')).settingsFor('site', overview.settings)))).toBeDefined();
    const ctxView = await data(env, 'getIssueContext', { issueKey: 'TIDE-2' });
    expect(ctxView.dataset).toBe('site');
    expect(ctxView.area.area.id).toBe('payments');
    expect(ctxView.area.leak.receipts).toEqual([]);
  });

  it('refuses a viewer who cannot browse a project of the map', async () => {
    const { env } = await synced();
    withPermissions(env, ['TIDE']);
    env.kv.dump();
    const r = await call(env, 'getMap', { dataset: 'site', period: 'last-90d' });
    expect(r).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(r.ok === false && r.error.message).toMatch(/projects you cannot open \(TIDE\)/);
  });

  it('starts an incremental sync for a stale map and shows the snapshot meanwhile', async () => {
    const { env } = await synced();
    env.clock.now = '2026-03-07T12:00:00.000Z';
    const map = await data(env, 'getMap', { dataset: 'site', period: 'last-90d' });
    expect(map.stale).toBe(true);
    expect(map.job?.state).toBe('queued');
    expect(env.queue).toHaveLength(1);
  });

  it('builds a case: a draft row, a job, one queue event, no duplicate on a double click', async () => {
    const { env } = await synced();
    const plan = await data(env, 'previewCase', { dataset: 'site', period: 'last-90d', areaId: 'payments' });
    expect(plan.paybackWeeks).not.toBeNull();
    const outdated = { ...plan, stories: [] };
    expect(await call(env, 'buildCase', { plan: outdated, epicProjectKey: 'TIDE' })).toMatchObject({ ok: false, error: { code: 'VERSION_CONFLICT' } });
    expect(env.caseEvents).toHaveLength(0);
    const a = await data(env, 'buildCase', { plan, epicProjectKey: 'TIDE', spaceId: '9' });
    const b = await data(env, 'buildCase', { plan, epicProjectKey: 'TIDE', spaceId: '9' });
    expect(b.caseId).toBe(a.caseId);
    expect(env.caseEvents).toHaveLength(1);
    expect(env.caseEvents[0]).toMatchObject({ caseId: a.caseId, accountId: 'acc-1', epicProjectKey: 'TIDE', spaceId: '9', dataset: 'site' });
    const row = await data(env, 'getCase', { caseId: a.caseId });
    expect(row).toMatchObject({ state: 'draft', areaId: 'payments', createdBy: 'acc-1', verdict: { state: 'waiting' } });
    expect(await call(env, 'markReworkDone', { caseId: a.caseId })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    await env.repo.updateCase({ ...row, state: 'done', epicKey: 'TIDE-92' }, row.version);
    const done = await data(env, 'markReworkDone', { caseId: a.caseId, doneAt: '2026-03-01T00:00:00.000Z' });
    expect(done.version).toBe(3);
    expect(done.reworkDoneAt).toBe('2026-03-01T00:00:00.000Z');
    expect((await data(env, 'listCases', { dataset: 'site' }))).toHaveLength(1);
  });
});

describe('getIssueContext access gate', () => {
  const foreignBug = {
    id: '40001',
    key: 'UT1-9',
    fields: {
      summary: 'Refund webhook retried after 504 from gateway',
      issuetype: { name: 'Bug' },
      status: { name: 'Done', statusCategory: { key: 'done' } },
      project: { key: 'UT1' },
      components: [{ name: 'Payments' }],
      labels: [],
      created: '2026-01-05T09:00:00.000+0000',
      resolutiondate: '2026-02-10T09:00:00.000+0000',
      worklog: { total: 1, worklogs: [{ id: 'fw1', started: '2026-02-05T09:00:00.000+0000', timeSpentSeconds: 20 * 3600, author: { accountId: 'acc-2' } }] },
    },
  };
  async function synced() {
    const base = site();
    const env = await makeEnv({ ...base, issues: [...base.issues, foreignBug] });
    withPermissions(env);
    await data(env, 'saveSettings', { patch: { projectKeys: ['TIDE'] }, expectedVersion: 1 });
    await env.pump();
    return env;
  }

  it('answers a viewer who can open everything, with the similar bug from the other project', async () => {
    const env = await synced();
    const r = await data(env, 'getIssueContext', { issueKey: 'TIDE-2' });
    expect(r.similar.map((x: { issueKey: string }) => x.issueKey)).toContain('UT1-9');
  });

  it('refuses a viewer who cannot browse the dataset projects, with no data', async () => {
    const env = await synced();
    withPermissions(env, ['TIDE']);
    expect(await call(env, 'getIssueContext', { issueKey: 'TIDE-2' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
  });

  it('refuses an issue key in a project the viewer cannot browse', async () => {
    const env = await synced();
    withPermissions(env, ['UT1']);
    const r = await call(env, 'getIssueContext', { issueKey: 'UT1-9' });
    expect(r).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(JSON.stringify(r)).not.toMatch(/Refund webhook/);
  });

  it('leaves out similar issues of projects the viewer cannot browse', async () => {
    const env = await synced();
    withPermissions(env, ['UT1']);
    const r = await data(env, 'getIssueContext', { issueKey: 'TIDE-2' });
    expect(r.similar.map((x: { issueKey: string }) => x.issueKey)).not.toContain('UT1-9');
    expect(JSON.stringify(r)).not.toMatch(/UT1-9/);
  });
});

describe('previewScope and the case retry', () => {
  it('previews a scope with a small number of requests, and refuses unreadable projects', async () => {
    const env = await makeEnv(site());
    withPermissions(env);
    const r = await data(env, 'previewScope', { projectKeys: ['TIDE'], lookbackDays: 365 });
    expect(r).toMatchObject({ issues: 9, capped: false, cap: 5000, withWorklogs: 9 });
    expect(r.types.map((t: { name: string }) => t.name).sort()).toEqual(['Bug', 'Epic', 'Story']);
    expect(env.jira.calls.length).toBeLessThanOrEqual(25);
    withPermissions(env, ['TIDE']);
    expect(await call(env, 'previewScope', { projectKeys: ['TIDE'], lookbackDays: 365 })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await call(env, 'previewScope', { projectKeys: [], lookbackDays: 365 })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });

  it('retries an existing case without a new row; a running or finished one is refused', async () => {
    const env = await makeEnv(site());
    withPermissions(env);
    const row = {
      caseId: 'c-1', dataset: 'site', areaId: 'payments', areaName: 'Payments', createdAt: env.clock.now, createdBy: 'acc-1', state: 'done', pageError: 'Confluence is not connected',
      epicKey: 'TIDE-50', storyKeys: [], plan: {}, baseline: { weeks: [] }, verdict: { state: 'waiting' }, version: 1,
    };
    await env.repo.insertCase(row as never);
    await env.kv.set('job:j-old', { jobId: 'j-old', kind: 'case', dataset: 'site', state: 'running', processed: 0, startedAt: env.clock.now, heartbeatAt: env.clock.now });
    await env.kv.set('casejobid:c-1', 'j-old');
    expect(await call(env, 'buildCase', { caseId: 'c-1', epicProjectKey: 'TIDE' })).toMatchObject({ ok: false, error: { code: 'JOB_RUNNING' } });
    await env.kv.set('job:j-old', { jobId: 'j-old', kind: 'case', dataset: 'site', state: 'done', processed: 0, startedAt: env.clock.now, heartbeatAt: env.clock.now });
    const again = await data(env, 'buildCase', { caseId: 'c-1', epicProjectKey: 'TIDE', spaceId: '9' });
    expect(again.caseId).toBe('c-1');
    expect(env.caseEvents).toHaveLength(1);
    expect(env.caseEvents[0]).toMatchObject({ caseId: 'c-1', spaceId: '9', epicProjectKey: 'TIDE' });
    expect(await env.repo.listCases('site')).toHaveLength(1);
    await env.kv.set('job:' + again.job.jobId, { ...again.job, state: 'done' });
    await env.repo.updateCase({ ...row, pageId: 'p-1', pageError: undefined } as never, 1);
    expect(await call(env, 'buildCase', { caseId: 'c-1', epicProjectKey: 'TIDE' })).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });
});

describe('where a case may be written', () => {
  async function ready() {
    const env = await makeEnv(site());
    withPermissions(env);
    await data(env, 'saveSettings', { patch: { projectKeys: ['TIDE'] }, expectedVersion: 1 });
    await env.pump();
    return env;
  }
  const row = (createdBy: string) => ({
    caseId: 'c-9', dataset: 'site', areaId: 'payments', areaName: 'Payments', createdAt: '2026-03-01T00:00:00.000Z', createdBy, state: 'done', pageError: 'no page',
    epicKey: 'TIDE-50', storyKeys: [], plan: {}, baseline: { weeks: [] }, verdict: { state: 'waiting' }, version: 1,
  });

  it('refuses a space the caller cannot create pages in, or does not see, on a first build and on a retry', async () => {
    const env = await ready();
    await env.repo.insertCase(row('acc-1') as never);
    for (const spaceId of ['10', '777']) {
      expect(await call(env, 'buildCase', { caseId: 'c-9', epicProjectKey: 'TIDE', spaceId })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
    const plan = await data(env, 'previewCase', { dataset: 'site', period: 'last-90d', areaId: (await data(env, 'getMap', { dataset: 'site', period: 'last-90d' })).areas[0].area.id }).catch(() => undefined);
    if (plan) expect(await call(env, 'buildCase', { plan, epicProjectKey: 'TIDE', spaceId: '10' })).toMatchObject({ ok: false });
    expect(env.caseEvents).toHaveLength(0);
    expect(await call(env, 'buildCase', { caseId: 'c-9', epicProjectKey: 'TIDE', spaceId: '9' })).toMatchObject({ ok: true });
  });

  it('refuses an epic project the caller cannot create issues in', async () => {
    const env = await ready();
    await env.repo.insertCase(row('acc-1') as never);
    withPermissions(env, [], ['TIDE']);
    expect(await call(env, 'buildCase', { caseId: 'c-9', epicProjectKey: 'TIDE' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(env.caseEvents).toHaveLength(0);
  });

  it('lets only the creator or a Jira admin retry a case', async () => {
    const env = await ready();
    await env.repo.insertCase(row('acc-2') as never);
    withPermissions(env, [], [], false);
    expect(await call(env, 'buildCase', { caseId: 'c-9', epicProjectKey: 'TIDE' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    withPermissions(env, [], [], true);
    expect(await call(env, 'buildCase', { caseId: 'c-9', epicProjectKey: 'TIDE' })).toMatchObject({ ok: true });
  });
});
