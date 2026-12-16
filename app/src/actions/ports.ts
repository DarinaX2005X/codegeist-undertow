import { EXAMPLE_AS_OF } from '../sample/clock';
// The production binding of the action ports: Forge SQL and KVS through the shared storage layer, Jira as the viewer.
// Kept apart from the handlers so they run in unit tests on plain memory.
import { asApp, getAppContext, route } from '@forge/api';
import { randomUUID } from 'node:crypto';
import { loadSample, anchorOf, SAMPLE_PRODUCT, sampleSettings } from '../sample';
import { ACTION_LIMITS } from '../api/contract';
import type { Settings } from '../engine/types';
import { jiraAsViewer } from '../jira/client';
import { projectsNotBrowsable } from '../jira/access';
import { KV, forgeKv, type Kv } from '../storage/kvs';
import { forgeSql } from '../storage/sql';
import { Repo } from '../storage/repo';
import { applyMigrations } from '../storage/migrations';
import { loadSettings } from '../storage/settings';
import { loadDatasetState } from '../storage/jobstate';
import type { ActionDeps, Bundle } from './types';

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
      if (settings.projectKeys.length && state.lastSyncAt && state.readAs) {
        const facts = await repo.loadFacts('site');
        if (facts.length) return { dataset: 'site', facts, settings, readAs: state.readAs, lastSyncAt: state.lastSyncAt, projectKeys: state.projectKeys };
      }

      const merged: Settings = sampleSettings();
      return { dataset: 'sample', sampleAsOf: EXAMPLE_AS_OF, facts: loadSample(anchorOf(EXAMPLE_AS_OF)), settings: merged, projectKeys: [], sampleName: SAMPLE_PRODUCT.name };
    },

    async deniedProjects(_accountId, bundle) {
      return projectsNotBrowsable(jiraAsViewer(), bundle.projectKeys);
    },

    listCases: (dataset) => repo.listCases(dataset),
    listNotes: (dataset, areaId) => repo.listDebtNotes(dataset, areaId),
    stageNote: (note) => kv.set(KV.draft(note.noteId), note, ACTION_LIMITS.noteDraftSeconds),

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
