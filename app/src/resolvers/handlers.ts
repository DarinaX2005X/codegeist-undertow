// The UI API: one handler per name of contract.ts > UiApi. Handlers throw `ApiFailure` for answers the screen must
// show in words; the routing table turns it into `{ ok: false, error }`. Identity is the context's accountId, never the payload.
import type { AreaView, CaseOverrides, DevActivity, IssueContextView, Overview, SeedState, SpaceInfo, UiApiName, UiData, UiPayload } from '../api/contract';
import { fail, ok } from '../api/respond';
import type { ApiResponse } from '../api/contract';
import { planCase } from '../engine/plan';
import { similarIssues } from '../engine/similar';
import { verdict, verdictFor } from '../engine/verdict';
import { EngineError, median } from '../engine/util';
import type { AreaResult, CasePlan, DebtNote, ReworkCase, Settings } from '../engine/types';
import { canCreateIssues, isJiraAdmin, listBrowsableProjects, listConfluenceSpaces, projectsNotBrowsable } from '../jira/access';
import { JiraRateLimited } from '../jira/client';
import { previewScope } from '../jira/scope';
import { startSync } from '../jobs/sync';
import { settingsFor, settingsHash } from '../storage/config';
import type { CaseEventBody } from '../storage/events';
import { createJob, getJob, loadDatasetState, patchJob, saveDatasetState } from '../storage/jobstate';
import { KV } from '../storage/kvs';
import { checkPatch, loadSettings, saveSettings } from '../storage/settings';
import { bundledCases, bundledNotes } from './bundled';
import {
  ApiFailure,
  autoSync,
  factsOf,
  mapAccess,
  readSeed,
  requireDataset,
  requirePeriod,
  requireViewer,
  sampleSource,
  viewDataset,
  assertMayRead,
  deniedProjects,
} from './dataset';
import { devPort, seedPort } from './ports';
import type { Services } from './services';
import type { UiContext } from './types';

type Handler<N extends UiApiName> = (p: UiPayload<N>, ctx: UiContext) => Promise<UiData<N>>;
type Handlers = { [N in UiApiName]: Handler<N> };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const asObj = (v: unknown): Record<string, unknown> => (isObj(v) ? v : {});
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;

function engineFailure(e: unknown): never {
  if (e instanceof EngineError) throw new ApiFailure(e.code, e.message);
  throw e;
}

function requireAreaId(v: unknown): string {
  if (typeof v !== 'string' || !v.trim() || v.length > 255) throw new ApiFailure('INVALID_INPUT', 'Choose a product area.');
  return v;
}

function cleanOverrides(v: unknown): CaseOverrides | undefined {
  if (!isObj(v)) return undefined;
  const out: CaseOverrides = {};
  if (v.afterWindowWeeks !== undefined) {
    const n = Number(v.afterWindowWeeks);
    if (!Number.isInteger(n) || n < 4 || n > 12) throw new ApiFailure('INVALID_INPUT', 'Check the result after 4 to 12 weeks.');
    out.afterWindowWeeks = n;
  }
  if (v.targetShare !== undefined) {
    const n = Number(v.targetShare);
    if (!Number.isFinite(n) || n < 0 || n > 1) throw new ApiFailure('INVALID_INPUT', 'The target share of leaked hours is between 0% and 100%.');
    out.targetShare = n;
  }
  if (isObj(v.storyCosts)) {
    const costs: Record<string, number> = {};
    for (const [k, c] of Object.entries(v.storyCosts)) {
      const n = Number(c);
      if (!Number.isFinite(n) || n < 0 || n > 2000) throw new ApiFailure('INVALID_INPUT', 'A story costs between 0 and 2,000 hours.');
      costs[k] = n;
    }
    out.storyCosts = costs;
  }
  return out;
}

export function makeHandlers(svc: Services): Handlers {
  const defaultPeriod = async () => (await loadSettings(svc.kv)).defaultPeriod;

  const casesOf = async (dataset: 'sample' | 'site', user: Settings): Promise<ReworkCase[]> => {
    await svc.migrate();
    const stored = await svc.repo.listCases(dataset);
    return dataset === 'sample' ? [...bundledCases(svc.now(), user), ...stored] : stored;
  };

  const confluenceConnected = async (accountId: string): Promise<boolean> => {
    const hit = await svc.kv.get<{ connected: boolean }>(KV.confluence(accountId));
    if (hit) return hit.connected;
    let connected = false;
    try {
      connected = (await svc.confluence().request('GET', '/wiki/api/v2/spaces?limit=1')).ok;
    } catch {
      connected = false;
    }
    await svc.kv.set(KV.confluence(accountId), { connected }, 600);
    return connected;
  };

  /** The viewer's own rights decide where a case is written: the epic's project and the Confluence space. */
  const assertMayWriteTargets = async (epicProjectKey: string, spaceId: string | undefined): Promise<void> => {
    if (!(await canCreateIssues(svc.jira(), epicProjectKey))) {
      throw new ApiFailure('FORBIDDEN', `You cannot create issues in ${epicProjectKey}, so the epic cannot be written there as you. Choose another project.`);
    }
    if (!spaceId) return;
    const spaces = await listConfluenceSpaces(svc.confluence());
    const space = spaces.connected ? spaces.spaces.find((s) => s.id === spaceId) : undefined;
    if (!space) throw new ApiFailure('FORBIDDEN', 'That Confluence space is not one you can open, so the page cannot be written there as you. Choose another space.');
    if (!space.canCreate) throw new ApiFailure('FORBIDDEN', `You cannot create pages in the space ${space.key}. Choose another space.`);
  };

  /** A retry of a case already in storage: the consumer resumes from its state (and redoes only the page when `pageError` is set). */
  const retryCase = async (accountId: string, body: Record<string, unknown>) => {
    const id = body.caseId;
    if (typeof id !== 'string' || !id || id.length > 80) throw new ApiFailure('INVALID_INPUT', 'Which case?');
    await svc.migrate();
    const c = await svc.repo.getCase(id);
    if (!c) throw new ApiFailure('INVALID_INPUT', 'That case does not exist, or it was removed.');
    await assertMayRead(svc, accountId, c.dataset, await loadDatasetState(svc.kv, c.dataset));
    if (c.createdBy !== accountId && !(await isJiraAdmin(svc.jira()))) throw new ApiFailure('FORBIDDEN', 'Only the person who built this case, or a Jira administrator, can retry it.');
    const priorId = await svc.kv.get<string>(`casejobid:${id}`);
    const prior = priorId ? await getJob(svc.kv, priorId) : undefined;
    if (prior && (prior.state === 'queued' || prior.state === 'running' || prior.state === 'waiting_rate_limit')) {
      throw new ApiFailure('JOB_RUNNING', 'This case is still being built.');
    }
    let epicProjectKey = typeof body.epicProjectKey === 'string' ? body.epicProjectKey.trim().toUpperCase() : '';
    if (!PROJECT_KEY.test(epicProjectKey) && c.epicKey) epicProjectKey = c.epicKey.slice(0, c.epicKey.lastIndexOf('-'));
    if (!PROJECT_KEY.test(epicProjectKey)) throw new ApiFailure('INVALID_INPUT', 'Choose the Jira project for the epic.');
    const spaceId = typeof body.spaceId === 'string' && body.spaceId.length <= 40 ? body.spaceId : undefined;
    await assertMayWriteTargets(epicProjectKey, spaceId);
    let started: { jobId: string; caseId: string };
    try {
      started = await svc.retryCase({ caseId: id, accountId, epicProjectKey, ...(spaceId ? { spaceId } : {}), ...(body.withPage === true ? { withPage: true } : {}) });
    } catch (e) {
      if (e instanceof Error && e.name === 'CaseStepError') throw new ApiFailure(/still being built/.test(e.message) ? 'JOB_RUNNING' : 'INVALID_INPUT', e.message);
      throw e;
    }
    const job = await getJob(svc.kv, started.jobId);
    if (!job) throw new ApiFailure('INTERNAL', 'The retry started but its job record is missing. Reload the page.');
    await svc.kv.set(`casejobid:${id}`, started.jobId, 14 * 86_400);
    return { caseId: id, job };
  };

  const h: Handlers = {
    async getOverview(_p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const [settings, admin, confluence, sample, view] = await Promise.all([
        loadSettings(svc.kv),
        isJiraAdmin(svc.jira()).catch(() => false),
        confluenceConnected(accountId),
        sampleSource(svc),
        viewDataset(svc, 'site'),
      ]);
      const started = await autoSync(svc, accountId, view);
      const job = started ?? view.job;
      const data: Overview = {
        settings,
        isJiraAdmin: admin,
        confluenceConnected: confluence,
        datasets: {
          sample: { source: sample.source, ...(sample.projectKey ? { projectKey: sample.projectKey } : {}) },
          site: { configured: settings.projectKeys.length > 0, ...(view.state.lastSyncAt ? { lastSyncAt: view.state.lastSyncAt } : {}), ...(job ? { job } : {}) },
        },
      };
      return data;
    },

    async getMap(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const dataset = requireDataset(asObj(p).dataset);
      const period = requirePeriod(asObj(p).period, await defaultPeriod());
      const a = await mapAccess(svc, accountId, dataset, period);
      return { ...a.map, stale: a.stale, ...(a.job ? { job: a.job } : {}) };
    },

    async getArea(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const dataset = requireDataset(asObj(p).dataset);
      const areaId = requireAreaId(asObj(p).areaId);
      const period = requirePeriod(asObj(p).period, await defaultPeriod());
      const a = await mapAccess(svc, accountId, dataset, period);
      const area = a.map.areas.find((x) => x.area.id === areaId);
      if (!area) throw new ApiFailure('AREA_NOT_FOUND', `There is no area “${areaId}” in this map.`, { candidates: a.map.areas.slice(0, 8).map((x) => x.area.id) });
      const similarCases = (await casesOf(dataset, a.view.userSettings)).filter((c) => c.areaId === areaId);
      const stored = a.view.source === 'bundled' ? [] : await svc.repo.listDebtNotes(dataset, areaId);
      const notes: DebtNote[] = a.view.source === 'bundled' || dataset === 'sample' ? [...bundledNotes(svc.now()).filter((n) => n.areaId === areaId), ...stored] : stored;
      const view: AreaView = { ...area, similarCases, debtNotes: notes };
      return view;
    },

    async getDevActivity(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const dataset = requireDataset(asObj(p).dataset);
      const areaId = requireAreaId(asObj(p).areaId);
      const a = await mapAccess(svc, accountId, dataset, await defaultPeriod());
      const area = a.map.areas.find((x) => x.area.id === areaId);
      if (!area) throw new ApiFailure('AREA_NOT_FOUND', `There is no area “${areaId}” in this map.`);
      if (a.view.source === 'bundled') {
        const none: DevActivity = { available: false, reason: 'The bundled sample has no linked code. Put the sample into your Jira, or analyse your own projects, to see pull requests here.', pullRequests: [], deployments: [], teams: [] };
        return none;
      }
      const keys = area.leak.receipts.slice(0, 10).map((r) => r.issueKey);
      return devPort.activity({ dataset, areaId, accountId, issueKeys: keys });
    },

    async startSync(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const dataset = requireDataset(asObj(p).dataset);
      const settings = await loadSettings(svc.kv);
      let keys: string[];
      if (dataset === 'site') {
        keys = settings.projectKeys;
        if (!keys.length) throw new ApiFailure('NOT_CONFIGURED', 'Choose the Jira projects to analyse first.');
      } else {
        const seed = await readSeed(svc);
        if (seed?.state !== 'done' || !seed.projectKey) throw new ApiFailure('INVALID_INPUT', 'The sample project is not in your Jira yet. Put the sample into Jira first.');
        keys = [seed.projectKey];
      }
      const denied = await projectsNotBrowsable(svc.jira(), keys);
      if (denied.length) throw new ApiFailure('FORBIDDEN', `You cannot open ${denied.join(', ')}, so Undertow cannot read it as you.`);
      const r = await startSync(svc.syncDeps, { dataset, accountId, projectKeys: keys, lookbackDays: settings.lookbackDays, mode: 'auto' });
      return r.job;
    },

    async getJob(p, ctx) {
      requireViewer(ctx.accountId);
      const id = asObj(p).jobId;
      if (typeof id !== 'string' || !id || id.length > 80) throw new ApiFailure('INVALID_INPUT', 'Which job?');
      const job = await getJob(svc.kv, id);
      if (!job) throw new ApiFailure('INVALID_INPUT', 'That job is no longer there. Reload the page.');
      return job;
    },

    async saveSettings(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const body = asObj(p);
      const expected = Number(body.expectedVersion);
      if (!Number.isInteger(expected) || expected < 1) throw new ApiFailure('INVALID_INPUT', 'The settings version is missing. Reload the page.');
      const check = checkPatch(body.patch);
      if (!check.ok) throw new ApiFailure('INVALID_INPUT', check.message);
      if (check.patch.projectKeys?.length) {
        const mine = new Set((await listBrowsableProjects(svc.jira())).map((x) => x.key));
        const no = check.patch.projectKeys.filter((k) => !mine.has(k));
        if (no.length) throw new ApiFailure('INVALID_INPUT', `You cannot open ${no.join(', ')}, so it cannot be analysed as you.`);
      }
      const res = await saveSettings(svc.kv, check, expected, accountId);
      if (!res.ok) throw new ApiFailure('VERSION_CONFLICT', 'The settings were changed somewhere else since you opened them. Review the current values and save again.', { current: res.current });
      if (res.factsChanged) {
        const st = await loadDatasetState(svc.kv, 'site');
        await saveDatasetState(svc.kv, 'site', { ...st, stale: true });
        if (res.settings.projectKeys.length) {
          try {
            await startSync(svc.syncDeps, { dataset: 'site', accountId, projectKeys: res.settings.projectKeys, lookbackDays: res.settings.lookbackDays, mode: 'full' });
          } catch (e) {
            console.error('sync after settings not started', e);
          }
        }
      }
      return res.settings;
    },

    async listProjects(_p, ctx) {
      requireViewer(ctx.accountId);
      return listBrowsableProjects(svc.jira());
    },

    async listSpaces(_p, ctx) {
      requireViewer(ctx.accountId);
      const r = await listConfluenceSpaces(svc.confluence());
      if (!r.connected) throw new ApiFailure('CONFLUENCE_NOT_CONNECTED', r.reason);
      const spaces: SpaceInfo[] = r.spaces;
      return spaces;
    },

    async previewCase(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const dataset = requireDataset(asObj(p).dataset);
      const areaId = requireAreaId(asObj(p).areaId);
      const period = requirePeriod(asObj(p).period, await defaultPeriod());
      const overrides = cleanOverrides(asObj(p).overrides);
      const a = await mapAccess(svc, accountId, dataset, period);
      const facts = await factsOf(svc, a.view);
      try {
        return planCase(a.map, facts, areaId, a.view.settings, overrides);
      } catch (e) {
        return engineFailure(e);
      }
    },

    async buildCase(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const body = asObj(p);
      if (body.caseId !== undefined) return retryCase(accountId, body);
      const given = asObj(body.plan);
      const dataset = requireDataset(given.dataset);
      const areaId = requireAreaId(given.areaId);
      const period = requirePeriod(given.periodKey, await defaultPeriod());
      const view = await viewDataset(svc, dataset);
      if (view.source === 'bundled') throw new ApiFailure('INVALID_INPUT', 'A case is a real epic and a real page. Put the sample into your Jira first, then build the case there.');
      let epicProjectKey = typeof body.epicProjectKey === 'string' ? body.epicProjectKey.trim().toUpperCase() : '';
      if (dataset === 'sample') epicProjectKey = (await sampleSource(svc)).projectKey ?? epicProjectKey;
      if (!PROJECT_KEY.test(epicProjectKey)) throw new ApiFailure('INVALID_INPUT', 'Choose the Jira project for the epic.');
      const spaceId = typeof body.spaceId === 'string' && body.spaceId.length <= 40 ? body.spaceId : undefined;
      await assertMayWriteTargets(epicProjectKey, spaceId);

      // the plan is worked out again here from the stored facts: the client's copy only says which costs and targets were edited
      const a = await mapAccess(svc, accountId, dataset, period);
      const facts = await factsOf(svc, a.view);
      const storyCosts: Record<string, number> = {};
      if (Array.isArray(given.stories)) for (const s of given.stories) if (isObj(s) && typeof s.clusterKey === 'string' && Number.isFinite(Number(s.costHours))) storyCosts[s.clusterKey] = Math.min(2000, Math.max(0, Number(s.costHours)));
      let plan: CasePlan;
      try {
        plan = planCase(a.map, facts, areaId, a.view.settings, {
          ...(given.afterWindowWeeks !== undefined ? { afterWindowWeeks: Number(given.afterWindowWeeks) } : {}),
          ...(given.targetShare !== undefined ? { targetShare: Number(given.targetShare) } : {}),
          storyCosts,
        });
      } catch (e) {
        return engineFailure(e);
      }
      if (plan.paybackWeeks === null) throw new ApiFailure('NO_CASE_POSSIBLE', 'This area leaks no more than a typical area, so there is no case to build.');

      // a double click, or two tabs, return the case already being built
      const guard = `casejob:${dataset}:${areaId}:${accountId}`;
      const now = svc.now();
      const caseId = svc.newId();
      const jobId = svc.newId();
      if (!(await svc.kv.setIfAbsent(guard, { caseId, jobId }, 120))) {
        const prior = await svc.kv.get<{ caseId: string; jobId: string }>(guard);
        const job = prior ? await getJob(svc.kv, prior.jobId) : undefined;
        if (prior && job) return { caseId: prior.caseId, job };
      }
      await svc.migrate();
      const area = a.map.areas.find((x) => x.area.id === areaId);
      if (!area) throw new ApiFailure('AREA_NOT_FOUND', `There is no area “${areaId}” in this map.`);
      const row: ReworkCase = {
        caseId,
        dataset,
        areaId,
        areaName: area.area.name,
        createdAt: now,
        createdBy: accountId,
        state: 'draft',
        plan,
        baseline: { weeks: area.weekly.map((w) => ({ weekStart: w.weekStart, leak: w.leak, all: w.all })) },
        storyKeys: [],
        verdict: { state: 'waiting', weeksAfter: 0, windowWeeks: plan.afterWindowWeeks, beforeShare: area.leakShare, activityChanged: false, sentence: '' },
        version: 1,
      };
      row.verdict = verdict(row, [], now);
      await svc.repo.insertCase(row);
      const job = await createJob(svc.kv, 'case', dataset, now, jobId);
      await svc.kv.set(`casejobid:${caseId}`, jobId, 14 * 86_400);
      const event: CaseEventBody = { jobId, caseId, dataset, accountId, epicProjectKey, ...(spaceId ? { spaceId } : {}) };
      try {
        await svc.pushCase(event);
      } catch (e) {
        await patchJob(svc.kv, jobId, { state: 'failed', error: { code: 'INTERNAL', message: 'Undertow could not start building the case. Try again.' } });
        await svc.kv.delete(guard);
        throw e;
      }
      return { caseId, job };
    },

    async previewScope(p, ctx) {
      requireViewer(ctx.accountId);
      const body = asObj(p);
      const keys = Array.isArray(body.projectKeys) ? [...new Set(body.projectKeys.map((k) => String(k).trim().toUpperCase()))] : [];
      if (!keys.length || keys.length > 20 || keys.some((k) => !PROJECT_KEY.test(k))) throw new ApiFailure('INVALID_INPUT', 'Choose between 1 and 20 Jira projects.');
      const days = Number(body.lookbackDays);
      if (!Number.isInteger(days) || days < 30 || days > 3650) throw new ApiFailure('INVALID_INPUT', 'Look back between 30 days and 10 years (3,650 days).');
      const denied = await projectsNotBrowsable(svc.jira(), keys);
      if (denied.length) throw new ApiFailure('FORBIDDEN', `You cannot open ${denied.join(', ')}, so it cannot be previewed as you.`);
      return previewScope(svc.jira(), keys, days);
    },

    async getCase(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const id = asObj(p).caseId;
      if (typeof id !== 'string' || !id || id.length > 80) throw new ApiFailure('INVALID_INPUT', 'Which case?');
      await svc.migrate();
      const user = await loadSettings(svc.kv);
      const bundled = bundledCases(svc.now(), user).find((c) => c.caseId === id);
      if (bundled) return bundled;
      const stored = await svc.repo.getCase(id);
      if (!stored) throw new ApiFailure('INVALID_INPUT', 'That case does not exist, or it was removed.');
      await assertMayRead(svc, accountId, stored.dataset, await loadDatasetState(svc.kv, stored.dataset));
      return stored;
    },

    async listCases(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const dataset = requireDataset(asObj(p).dataset);
      const user = await loadSettings(svc.kv);
      const view = await viewDataset(svc, dataset);
      if (view.source === 'jira') await assertMayRead(svc, accountId, dataset, view.state);
      return casesOf(dataset, user);
    },

    async markReworkDone(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const body = asObj(p);
      const id = body.caseId;
      if (typeof id !== 'string' || !id) throw new ApiFailure('INVALID_INPUT', 'Which case?');
      const now = svc.now();
      let doneAt = now;
      if (body.doneAt !== undefined && body.doneAt !== null && body.doneAt !== '') {
        const t = typeof body.doneAt === 'string' ? Date.parse(body.doneAt) : NaN;
        if (Number.isNaN(t)) throw new ApiFailure('INVALID_INPUT', 'That is not a date.');
        if (t > Date.parse(now) + 86_400_000) throw new ApiFailure('INVALID_INPUT', 'The rework cannot be done in the future.');
        doneAt = new Date(t).toISOString();
      }
      await svc.migrate();
      const c = await svc.repo.getCase(id);
      if (!c) {
        const user = await loadSettings(svc.kv);
        if (bundledCases(now, user).some((x) => x.caseId === id)) throw new ApiFailure('INVALID_INPUT', 'The sample’s past cases are fixed examples. Build a case on your own data to mark it done.');
        throw new ApiFailure('INVALID_INPUT', 'That case does not exist, or it was removed.');
      }
      const view = await viewDataset(svc, c.dataset);
      await assertMayRead(svc, accountId, c.dataset, view.state);
      const facts = await factsOf(svc, view);
      const next: ReworkCase = { ...c, reworkDoneAt: doneAt };
      next.verdict = verdictFor(next, facts, view.settings, now);
      const saved = await svc.repo.updateCase(next, c.version);
      if (!saved) throw new ApiFailure('VERSION_CONFLICT', 'The case changed while you were marking it done. Reload and try again.');
      return saved;
    },

    async seedSample(_p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      if (!(await isJiraAdmin(svc.jira()))) throw new ApiFailure('FORBIDDEN', 'Creating the sample project needs a Jira administrator.');
      try {
        return await seedPort.start(accountId);
      } catch (e) {
        throw new ApiFailure('INTERNAL', e instanceof Error ? e.message : 'The sample could not be started.');
      }
    },

    async getSeed(_p, ctx) {
      requireViewer(ctx.accountId);
      return seedState(svc);
    },

    async removeSample(_p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      if (!(await isJiraAdmin(svc.jira()))) throw new ApiFailure('FORBIDDEN', 'Removing the sample project needs a Jira administrator.');
      try {
        return await seedPort.remove(accountId);
      } catch (e) {
        throw new ApiFailure('INTERNAL', e instanceof Error ? e.message : 'The sample project could not be removed.');
      }
    },

    async getIssueContext(p, ctx) {
      const accountId = requireViewer(ctx.accountId);
      const key = asObj(p).issueKey;
      if (typeof key !== 'string' || !ISSUE_KEY.test(key)) throw new ApiFailure('INVALID_INPUT', 'That is not an issue key.');
      await svc.migrate();
      const user = await loadSettings(svc.kv);
      let forbidden: ApiFailure | undefined;
      for (const dataset of ['site', 'sample'] as const) {
        if (dataset === 'sample' && (await sampleSource(svc)).source !== 'jira') continue;
        // the same gate as the map: the viewer must be able to browse every project the stored numbers cover
        const state = await loadDatasetState(svc.kv, dataset);
        try {
          await assertMayRead(svc, accountId, dataset, state);
        } catch (e) {
          if (e instanceof ApiFailure && e.code === 'FORBIDDEN') {
            forbidden = e;
            continue;
          }
          throw e;
        }
        const fact = await svc.repo.getFactByKey(dataset, key);
        if (!fact) continue;
        const issueProject = key.slice(0, key.lastIndexOf('-'));
        if ((await deniedProjects(svc, accountId, dataset, [...new Set([...state.projectKeys, issueProject])])).includes(issueProject)) {
          throw new ApiFailure('FORBIDDEN', `You cannot open ${issueProject}, so Undertow shows nothing about ${key}.`);
        }
        const settings = settingsFor(dataset, user);
        const map = await svc.repo.getSnapshot(dataset, user.defaultPeriod, settingsHash(settings));
        const areaId = fact.areas[0];
        const area = map?.areas.find((x) => x.area.id === areaId);
        if (!map || !area) return { dataset, rank: 0, similar: [], warn: false } satisfies IssueContextView;
        const ranked = map.areas.filter((x) => x.area.source !== 'none');
        const rank = ranked.findIndex((x) => x.area.id === area.area.id) + 1;
        const others = ranked.filter((x) => x.area.id !== area.area.id && x.allHours > 0).map((x) => x.leakShare);
        const typical = others.length ? median(others) : 0;
        const warn = rank > 0 && rank <= 3 && area.leak.hours >= 10 && area.leakShare >= typical * 1.25 && area.leakShare - typical >= 0.03;
        const facts = await svc.repo.loadFacts(dataset);
        const candidates = similarIssues(fact.summary, facts, area.area.id, 3, { settings, excludeKey: key });
        // only issues of projects the viewer may browse
        const projects = [...new Set(candidates.map((r) => r.issueKey.slice(0, r.issueKey.lastIndexOf('-'))))];
        const denied = new Set(projects.length ? await deniedProjects(svc, accountId, dataset, [...new Set([...state.projectKeys, issueProject, ...projects])]) : []);
        const similar = candidates.filter((r) => !denied.has(r.issueKey.slice(0, r.issueKey.lastIndexOf('-'))));
        return { dataset, area: withoutReceipts(area), rank, similar, warn } satisfies IssueContextView;
      }
      if (forbidden) throw forbidden;
      return { dataset: 'site', rank: 0, similar: [], warn: false } satisfies IssueContextView;
    },
  };
  return h;
}

function withoutReceipts(a: AreaResult): AreaResult {
  const bare = <T extends { receipts: unknown[] }>(m: T): T => ({ ...m, receipts: [] });
  return {
    ...a,
    leak: bare(a.leak),
    invested: bare(a.invested),
    unplanned: { bugs: bare(a.unplanned.bugs), incidents: bare(a.unplanned.incidents), reopened: bare(a.unplanned.reopened), total: bare(a.unplanned.total) },
    featureTax: { ...a.featureTax, excess: bare(a.featureTax.excess) },
  };
}

interface SeedRecord {
  state?: string;
  projectKey?: string;
  jobId?: string;
  counts?: Partial<SeedState['counts']>;
}

async function seedState(svc: Services): Promise<SeedState> {
  const seed = await svc.kv.get<SeedRecord>(KV.seed);
  const job = seed?.jobId ? await getJob(svc.kv, seed.jobId) : undefined;
  return {
    ...(job ? { job } : {}),
    ...(seed?.projectKey ? { projectKey: seed.projectKey } : {}),
    counts: { issues: seed?.counts?.issues ?? 0, worklogs: seed?.counts?.worklogs ?? 0, links: seed?.counts?.links ?? 0 },
  };
}

/** Wraps a handler so thrown ApiFailure and unexpected errors become the contract's error response. */
export function respond<N extends UiApiName>(name: N, handler: Handler<N>) {
  return async (payload: UiPayload<N>, ctx: UiContext): Promise<ApiResponse<UiData<N>>> => {
    try {
      return ok(await handler(payload, ctx));
    } catch (e) {
      if (e instanceof ApiFailure) return fail<UiData<N>>(e.code, e.message, e.extra);
      if (e instanceof JiraRateLimited) return fail<UiData<N>>('RATE_LIMITED', `Jira is limiting requests right now. Try again in ${e.retryAfterSeconds} seconds.`);
      console.error(`ui.${name} failed`, e);
      return fail<UiData<N>>('INTERNAL', 'Something went wrong on Undertow’s side. Try again.');
    }
  };
}
