import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@forge/events', () => ({ Queue: class { constructor(public opts: unknown) {} } }));
vi.mock('@forge/resolver', () => ({ default: class { define() { return this; } getDefinitions() { return {}; } } }));
vi.mock('@forge/sql', () => ({ migrationRunner: { enqueue: () => undefined, run: async () => [] }, sql: {} }));

import { anchorOf, loadSample, sampleSettings } from '../src/sample';
import { computeMap } from '../src/engine/map';
import { planCase } from '../src/engine/plan';
import type { ReworkCase } from '../src/engine/types';
import { verdict } from '../src/engine/verdict';
import { JiraRateLimited, type JiraClient, type JiraResult } from '../src/jira/client';
import { settingsFor, settingsHash } from '../src/storage/config';
import { createJob, getJob } from '../src/storage/jobstate';
import { memoryKv } from '../src/storage/kvs';
import { Repo } from '../src/storage/repo';
import { defaultSettings } from '../src/storage/settings';
import { caseLabel } from '../src/confluence/case-content';
import { allText } from '../src/confluence/adf';
import { retryCase, runCase, type CaseDeps, type CaseJobBody, type CaseRow } from '../src/jobs/case-run';
import { sqlitePort } from './jira-testkit';

const NOW = '2026-12-14T10:00:00.000Z';
const SITE = 'https://one.example.net';

interface FakeIssue { key: string; summary: string; epic: boolean; labels: string[]; parent?: string; description?: unknown }

function fakeJira(opts: { crashAfterCreates?: number; forbidCreate?: boolean; limitOnce?: number } = {}) {
  const issues: FakeIssue[] = [];
  const links: [string, string][] = [];
  const remote = new Map<string, string>();
  let creates = 0;
  let limited = false;
  const calls: string[] = [];
  const client: JiraClient = {
    async request<T>(method: string, path: string, body?: unknown): Promise<JiraResult<T>> {
      const out = (data: unknown, status = 200): JiraResult<T> => ({ status, ok: status < 300, data: data as T });
      const b = (body ?? {}) as Record<string, any>;
      calls.push(`${method} ${path.split('?')[0]}`);
      if (path === '/rest/api/3/serverInfo') return out({ baseUrl: SITE });
      if (path.startsWith('/rest/api/3/project/')) return out({ issueTypes: [{ id: '1', name: 'Epic', hierarchyLevel: 1 }, { id: '2', name: 'Story', hierarchyLevel: 0 }, { id: '3', name: 'Sub-task', subtask: true, hierarchyLevel: -1 }] });
      if (path.startsWith('/rest/api/3/issue/createmeta')) return out({}, 404);
      if (path === '/rest/api/3/search/jql') {
        const label = /labels = "([^"]+)"/.exec(String(b.jql))?.[1] ?? '';
        return out({ issues: issues.filter((i) => i.labels.includes(label)).map((i) => ({ key: i.key, fields: { summary: i.summary, issuetype: { name: i.epic ? 'Epic' : 'Story', hierarchyLevel: i.epic ? 1 : 0 } } })) });
      }
      if (method === 'POST' && path === '/rest/api/3/issue') {
        if (opts.forbidCreate) return out({ errorMessages: ['You do not have permission to create issues'] }, 403);
        if (opts.limitOnce && !limited && creates === opts.limitOnce) {
          limited = true;
          throw new JiraRateLimited(2000, 429);
        }
        const f = b.fields;
        creates++;
        const key = `TIDE-${100 + creates}`;
        issues.push({ key, summary: f.summary, epic: f.issuetype.id === '1', labels: f.labels, parent: f.parent?.key, description: f.description });
        if (opts.crashAfterCreates === creates) throw new Error('worker killed');
        return out({ key, id: String(creates) }, 201);
      }
      if (path === '/rest/api/3/issueLinkType') return out({ issueLinkTypes: [{ id: '1', name: 'Blocks' }, { id: '2', name: 'Relates', inward: 'relates to', outward: 'relates to' }] });
      const il = /^\/rest\/api\/3\/issue\/([A-Z0-9-]+)$/.exec(path.split('?')[0] ?? '');
      if (method === 'GET' && il && path.includes('issuelinks')) {
        const k = il[1] ?? '';
        return out({ fields: { issuelinks: links.filter(([a, c]) => a === k || c === k).map(([a, c]) => (a === k ? { outwardIssue: { key: c } } : { inwardIssue: { key: a } })) } });
      }
      if (method === 'POST' && path === '/rest/api/3/issueLink') {
        links.push([b.inwardIssue.key, b.outwardIssue.key]);
        return out({}, 201);
      }
      if (method === 'PUT' && il) {
        const is = issues.find((i) => i.key === il[1]);
        if (is) is.description = b.fields.description;
        return out({}, 204);
      }
      const rl = /^\/rest\/api\/3\/issue\/([A-Z0-9-]+)\/remotelink$/.exec(path);
      if (rl) {
        remote.set(`${rl[1]}|${b.globalId}`, b.object.url);
        return out({}, 201);
      }
      return out({ errorMessages: [`unexpected ${method} ${path}`] }, 404);
    },
  };
  return { client, issues, links, remote, calls, creates: () => creates };
}

interface Page { id: string; title: string; body: string }

function fakeConfluence(mode: { status?: number; titleTaken?: string } = {}) {
  const pages: Page[] = [];
  let posts = 0;
  const client: JiraClient = {
    async request<T>(method: string, path: string, body?: unknown): Promise<JiraResult<T>> {
      const out = (data: unknown, status = 200): JiraResult<T> => ({ status, ok: status < 300, data: data as T });
      const b = (body ?? {}) as Record<string, any>;
      if (method === 'POST' && path === '/wiki/api/v2/pages') {
        posts++;
        if (mode.status) return out({ errors: [{ title: 'denied' }] }, mode.status);
        if (pages.some((p) => p.title === b.title) || b.title === mode.titleTaken) return out({ errors: [{ status: 400, title: 'A page with this title already exists: A page already exists in the space with the same title.' }] }, 400);
        const id = String(900 + pages.length);
        pages.push({ id, title: b.title, body: b.body.value });
        return out({ id, title: b.title, _links: { base: `${SITE}/wiki`, webui: `/spaces/TS/pages/${id}/x` } }, 200);
      }
      if (method === 'GET' && path.startsWith('/wiki/api/v2/pages?')) {
        const title = decodeURIComponent(/title=([^&]*)/.exec(path)?.[1] ?? '');
        return out({ results: pages.filter((p) => p.title === title).map((p) => ({ id: p.id, title: p.title, body: { atlas_doc_format: { value: p.body } }, _links: { base: `${SITE}/wiki`, webui: `/spaces/TS/pages/${p.id}/x` } })) });
      }
      const one = /^\/wiki\/api\/v2\/pages\/(\d+)/.exec(path);
      if (one) {
        const p = pages.find((x) => x.id === one[1]);
        return p ? out({ id: p.id, body: { atlas_doc_format: { value: p.body } } }) : out({}, 404);
      }
      return out({}, 404);
    },
  };
  return { client, pages, posts: () => posts };
}

async function world(parts: { jira?: ReturnType<typeof fakeJira>; conf?: ReturnType<typeof fakeConfluence>; macro?: boolean } = {}) {
  const jira = parts.jira ?? fakeJira();
  const conf = parts.conf ?? fakeConfluence();
  const repo = new Repo(sqlitePort());
  const kv = memoryKv();
  const facts = loadSample(anchorOf(NOW));
  const settings = settingsFor('sample', defaultSettings());
  const map = computeMap(facts, settings, 'last-90d', NOW);
  const area = map.areas.find((a) => planCase(map, facts, a.area.id, settings).paybackWeeks !== null);
  if (!area) throw new Error('the sample has no area with a case');
  const plan = planCase(map, facts, area.area.id, settings);
  const caseId = 'case-aaaa1111-bbbb-2222-cccc-333344445555';
  const row: ReworkCase = {
    caseId, dataset: 'sample', areaId: area.area.id, areaName: area.area.name, createdAt: NOW, createdBy: 'acc-1', state: 'draft', plan,
    baseline: { weeks: area.weekly.map((w) => ({ weekStart: w.weekStart, leak: w.leak, all: w.all })) }, storyKeys: [],
    verdict: { state: 'waiting', weeksAfter: 0, windowWeeks: plan.afterWindowWeeks, beforeShare: area.leakShare, activityChanged: false, sentence: '' }, version: 1,
  };
  row.verdict = verdict(row, [], NOW);
  await repo.insertCase(row);
  await repo.putSnapshot('sample', settingsHash(settings), map);
  const pushed: { body: CaseJobBody; delay?: number }[] = [];
  let n = 0;
  const deps: CaseDeps = {
    repo, kv, jira: () => jira.client, confluence: () => conf.client, now: () => NOW, sleep: async () => undefined,
    push: async (body, delay) => void pushed.push({ body, ...(delay ? { delay } : {}) }), newId: () => `job-${++n}`,
    macro: () => (parts.macro === false ? undefined : { appId: 'app-uuid', envId: 'env-uuid' }),
  };
  const event = async (extra: Partial<CaseJobBody> = {}): Promise<CaseJobBody> => {
    const jobId = `ev-${++n}`;
    await createJob(kv, 'case', 'sample', NOW, jobId);
    return { jobId, caseId, dataset: 'sample', accountId: 'acc-1', epicProjectKey: 'TIDE', spaceId: '77', ...extra };
  };
  const get = async (): Promise<CaseRow> => (await repo.getCase(caseId)) as CaseRow;
  return { jira, conf, repo, kv, deps, event, get, plan, caseId, pushed };
}

describe('case builder step machine', () => {
  it('builds epic, stories, links and page that reference each other', async () => {
    const w = await world();
    const ev = await w.event();
    expect(await runCase(w.deps, ev)).toBe('done');
    const row = await w.get();
    expect(row.state).toBe('done');
    expect(row.epicKey).toBeDefined();
    expect(row.storyKeys).toHaveLength(w.plan.stories.length);
    expect(w.jira.issues.filter((i) => i.epic)).toHaveLength(1);
    expect(w.jira.issues.filter((i) => !i.epic).every((i) => i.parent === row.epicKey)).toBe(true);
    // every story is linked to issues it comes from
    expect(w.jira.links.length).toBeGreaterThan(0);
    for (const [from] of w.jira.links) expect(row.storyKeys).toContain(from);
    // the page holds the epic, the stories, the case id for the live macro, and the epic got the page back
    expect(w.conf.pages).toHaveLength(1);
    const page = w.conf.pages[0]!;
    expect(page.body).toContain(row.epicKey as string);
    for (const k of row.storyKeys) expect(page.body).toContain(k);
    expect(page.body).toContain('app-uuid/env-uuid/static/undertow-case');
    expect(JSON.parse(page.body).content.some((n: { type: string }) => n.type === 'extension')).toBe(true);
    expect(allText(JSON.parse(page.body))).toContain(w.caseId);
    expect(row.pageUrl).toBe(`${SITE}/wiki/spaces/TS/pages/${page.id}/x`);
    expect([...w.jira.remote.values()]).toEqual([row.pageUrl]);
    expect(JSON.stringify(w.jira.issues.find((i) => i.epic)?.description)).toContain(row.pageUrl as string);
    expect((await getJob(w.kv, ev.jobId))?.state).toBe('done');
  });

  it('an event delivered twice makes nothing twice', async () => {
    const w = await world();
    await runCase(w.deps, await w.event());
    const issues = w.jira.issues.length;
    const links = w.jira.links.length;
    expect(await runCase(w.deps, await w.event())).toBe('done');
    expect(w.jira.issues).toHaveLength(issues);
    expect(w.jira.links).toHaveLength(links);
    expect(w.conf.pages).toHaveLength(1);
    expect(w.conf.posts()).toBe(1);
  });

  it.each([1, 2, 3])('a crash right after Jira created issue %i resumes without duplicates', async (n) => {
    const jira = fakeJira({ crashAfterCreates: n });
    const w = await world({ jira });
    expect(await runCase(w.deps, await w.event())).toBe('failed');
    const failed = await w.get();
    expect(failed.state).toBe('failed');
    // the retry (a new event, as the queue or a person would send) finishes the case
    jira.issues.forEach(() => undefined);
    expect(await runCase(w.deps, await w.event({ retry: true }))).toBe('done');
    const row = await w.get();
    expect(w.jira.issues.filter((i) => i.epic)).toHaveLength(1);
    expect(w.jira.issues).toHaveLength(1 + w.plan.stories.length);
    expect(new Set(w.jira.issues.map((i) => i.key)).size).toBe(w.jira.issues.length);
    expect(row.storyKeys).toHaveLength(w.plan.stories.length);
    expect(w.conf.pages).toHaveLength(1);
    const pairs = w.jira.links.map((l) => l.join('>'));
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it('a crash after the page was created adopts that page instead of making a second', async () => {
    const w = await world();
    await runCase(w.deps, await w.event());
    // lose the record of the page, as if the worker died before saving it
    const row = await w.get();
    await w.repo.updateCase({ ...row, state: 'links_created', pageId: undefined, pageUrl: undefined } as ReworkCase, row.version);
    expect(await runCase(w.deps, await w.event())).toBe('done');
    expect(w.conf.pages).toHaveLength(1);
    expect((await w.get()).pageId).toBe(w.conf.pages[0]?.id);
  });

  it('epicOnly makes epic and stories and no page, with no pageError', async () => {
    const w = await world();
    expect(await runCase(w.deps, await w.event({ epicOnly: true, spaceId: undefined }))).toBe('done');
    const row = await w.get();
    expect(row.state).toBe('done');
    expect(row.pageId).toBeUndefined();
    expect(row.pageError).toBeUndefined();
    expect(w.conf.posts()).toBe(0);
    expect(w.jira.issues).toHaveLength(1 + w.plan.stories.length);
    // a retry of an epic-only case does not invent a page
    await expect(retryCase(w.deps, { caseId: w.caseId, accountId: 'acc-1' })).rejects.toThrow(/Nothing is left/);
  });

  it('a 403 on the page step ends with the epic done, a clear pageError, and a retry of that step only', async () => {
    const conf = fakeConfluence({ status: 403 });
    const w = await world({ conf });
    const ev = await w.event();
    expect(await runCase(w.deps, ev)).toBe('page_failed');
    const row = await w.get();
    expect(row.state).toBe('done');
    expect(row.epicKey).toBeDefined();
    expect(row.pageId).toBeUndefined();
    expect(row.pageError).toMatch(/cannot create pages in that Confluence space/);
    expect((await getJob(w.kv, ev.jobId))?.state).toBe('done');
    const issues = w.jira.issues.length;
    // permission fixed: only the page and its link are made
    conf.client.request = fakeConfluence().client.request;
    const retry = await retryCase(w.deps, { caseId: w.caseId, accountId: 'acc-1', spaceId: '77' });
    const body = w.pushed.at(-1)?.body as CaseJobBody;
    expect(body.jobId).toBe(retry.jobId);
    expect(body.retryPage).toBe(true);
    expect(await runCase(w.deps, body)).toBe('done');
    expect(w.jira.issues).toHaveLength(issues);
    const after = await w.get();
    expect(after.pageId).toBeDefined();
    expect(after.pageError).toBeUndefined();
  });

  it('Confluence not connected (404) is the same path', async () => {
    const w = await world({ conf: fakeConfluence({ status: 404 }) });
    expect(await runCase(w.deps, await w.event())).toBe('page_failed');
    expect((await w.get()).pageError).toMatch(/not connected/);
  });

  it('a case without a chosen space finishes with the epic and says so', async () => {
    const w = await world();
    expect(await runCase(w.deps, await w.event({ spaceId: undefined }))).toBe('page_failed');
    expect((await w.get()).pageError).toMatch(/No Confluence space/);
    expect(w.conf.posts()).toBe(0);
  });

  it('a title taken by someone else gets a date, never a second page for the case', async () => {
    const w = await world({ conf: fakeConfluence({ titleTaken: 'Rework case: Payments, last 90 days' }) });
    await runCase(w.deps, await w.event());
    expect(w.conf.pages).toHaveLength(1);
    expect(w.conf.pages[0]?.title).toContain('(2026-12-14)');
  });

  it('a refused epic stops the case with a readable reason and no page', async () => {
    const w = await world({ jira: fakeJira({ forbidCreate: true }) });
    const ev = await w.event();
    expect(await runCase(w.deps, ev)).toBe('failed');
    const row = await w.get();
    expect(row.state).toBe('failed');
    expect(row.buildError).toMatch(/did not let you/);
    expect((await getJob(w.kv, ev.jobId))?.state).toBe('failed');
    expect(w.conf.posts()).toBe(0);
  });

  it('a long rate limit hands the same event back to the queue and the resumed run finishes', async () => {
    const jira = fakeJira({ limitOnce: 2 });
    const w = await world({ jira });
    const ev = await w.event();
    expect(await runCase(w.deps, ev)).toBe('deferred');
    expect(w.pushed).toHaveLength(1);
    expect(w.pushed[0]?.delay).toBe(2000);
    expect((await getJob(w.kv, ev.jobId))?.state).toBe('waiting_rate_limit');
    expect(await runCase(w.deps, w.pushed[0]!.body)).toBe('done');
    expect(w.jira.issues).toHaveLength(1 + w.plan.stories.length);
  });

  it('two consumers receiving the identical job at the same time cannot both create issues', async () => {
    const w = await world();
    const event = await w.event();
    const outcomes = await Promise.all([runCase(w.deps, event), runCase(w.deps, event)]);
    expect(outcomes.sort()).toEqual(['done', 'dropped']);
    expect(w.jira.issues).toHaveLength(1 + w.plan.stories.length);
    expect(w.conf.posts()).toBe(1);
    expect((await getJob(w.kv, event.jobId))?.state).toBe('done');
  });

  it('a second run that arrives while one holds the case is dropped', async () => {
    const w = await world();
    await w.kv.set(`lease:case:${w.caseId}`, { jobId: 'other', at: NOW }, 600);
    expect(await runCase(w.deps, await w.event())).toBe('dropped');
    expect(w.jira.calls).toHaveLength(0);
  });

  it('the issues carry the case label so they can be found again', async () => {
    const w = await world();
    await runCase(w.deps, await w.event());
    expect(w.jira.issues.every((i) => i.labels.includes(caseLabel(w.caseId)))).toBe(true);
  });

  it('settings are not needed: the page also works without the macro ids', async () => {
    const w = await world({ macro: false });
    expect(await runCase(w.deps, await w.event())).toBe('done');
    expect(w.conf.pages[0]?.body).not.toContain('/static/undertow-case');
  });

  it('keeps unused sampleSettings import honest', () => {
    expect(sampleSettings().areaSource).toBeDefined();
  });
});
