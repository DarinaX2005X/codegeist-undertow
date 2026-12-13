// The production binding of the action ports: Forge SQL and KVS through the shared storage layer, Jira as the viewer.
// Kept apart from the handlers so they run in unit tests on plain memory.
import { asApp, getAppContext, route } from '@forge/api';
import { randomUUID } from 'node:crypto';
import { loadSample, anchorOf, SAMPLE_PRODUCT, sampleSettings } from '../sample';
import type { Job, ReworkCase, Settings } from '../engine/types';
import { jiraAsViewer } from '../jira/client';
import { projectsNotBrowsable } from '../jira/access';
import { forgeKv, type Kv } from '../storage/kvs';
import { forgeSql } from '../storage/sql';
import { Repo } from '../storage/repo';
import { applyMigrations } from '../storage/migrations';
import { loadSettings } from '../storage/settings';
import { createJob, getJob, loadDatasetState } from '../storage/jobstate';
import type { ActionDeps, Bundle } from './types';

const PERM_TTL_SECONDS = 600;
const SITE_TTL_SECONDS = 86_400;

async function siteUrl(kv: Kv, known?: string): Promise<string | undefined> {
  if (known) return known;
  const cached = await kv.get<string>('act:site');
  if (cached) return cached;
  try {
    const res = await asApp().requestJira(route`/rest/api/3/serverInfo`);
    if (!res.ok) return undefined;
    const base = ((await res.json()) as { baseUrl?: string }).baseUrl?.replace(/\/+$/, '');
    if (base) await kv.set('act:site', base, SITE_TTL_SECONDS);
    return base;
  } catch {
    return undefined;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export function forgeDeps(): ActionDeps {
  const kv = forgeKv();
  const repo = new Repo(forgeSql());
  return {
    now: () => new Date().toISOString(),
    newId: () => randomUUID(),

    async loadBundle(): Promise<Bundle> {
      await applyMigrations();
      const settings = await loadSettings(kv);
      const state = await loadDatasetState(kv, 'site');
      if (state.lastSyncAt) {
        const facts = await repo.loadFacts('site');
        if (facts.length) return { dataset: 'site', facts, settings, lastSyncAt: state.lastSyncAt, projectKeys: state.projectKeys };
      }
      const now = new Date().toISOString();
      const base = sampleSettings();
      const merged: Settings = {
        ...base,
        afterWindowWeeks: settings.afterWindowWeeks,
        ...(settings.hourlyRate !== undefined ? { hourlyRate: settings.hourlyRate } : {}),
        ...(settings.currency ? { currency: settings.currency } : {}),
        ...(settings.confluenceSpaceId ? { confluenceSpaceId: settings.confluenceSpaceId } : {}),
        ...(settings.sampleProjectKey ? { sampleProjectKey: settings.sampleProjectKey } : {}),
      };
      return { dataset: 'sample', facts: loadSample(anchorOf(now)), settings: merged, projectKeys: [], sampleName: SAMPLE_PRODUCT.name };
    },

    async deniedProjects(accountId, bundle) {
      if (bundle.dataset !== 'site' || !bundle.projectKeys.length) return [];
      const key = `actperm:${accountId}`;
      const scope = [...bundle.projectKeys].sort().join(',');
      const cached = await kv.get<{ scope: string; denied: string[] }>(key);
      if (cached && cached.scope === scope) return cached.denied;
      const denied = await projectsNotBrowsable(jiraAsViewer(), bundle.projectKeys);
      await kv.set(key, { scope, denied }, PERM_TTL_SECONDS);
      return denied;
    },

    listCases: (dataset) => repo.listCases(dataset),
    listNotes: (dataset, areaId) => repo.listDebtNotes(dataset, areaId),
    addNote: (note) => repo.addDebtNote(note),

    async startCase(row: ReworkCase, body) {
      await repo.insertCase(row);
      const jobId = randomUUID();
      try {
        await createJob(kv, 'case', row.dataset, row.createdAt, jobId);
        const { caseQueue } = await import('../jobs');
        await caseQueue.push({ body: { ...body, jobId } });
      } catch (e) {
        await repo.deleteCase(row.dataset, row.caseId);
        throw e;
      }
      return { jobId };
    },

    async waitForCase(caseId, jobId, timeoutMs) {
      const until = Date.now() + timeoutMs;
      let last: { case?: ReworkCase; job?: Job } = {};
      for (;;) {
        const c = await repo.getCase(caseId);
        const job = await getJob(kv, jobId);
        last = { ...(c ? { case: c } : {}), ...(job ? { job } : {}) };
        if (c && (c.state === 'done' || c.state === 'failed')) return last;
        if (job && (job.state === 'done' || job.state === 'failed')) return last;
        if (Date.now() + 1500 >= until) return last;
        await sleep(1500);
      }
    },

    async appBase(bundle) {
      const ctx = getAppContext();
      const appId = String(ctx.appAri).split('app/')[1] ?? '';
      const envId = String(ctx.environmentAri).split('/').pop() ?? '';
      const state = await loadDatasetState(kv, 'site');
      const site = await siteUrl(kv, state.siteUrl);
      return `${site ?? ''}/jira/apps/${appId}/${envId}`;
    },
  };
}
