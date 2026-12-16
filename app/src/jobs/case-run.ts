// The case builder (PLAN > Building the case): epic, stories, links, page, page link on the epic. The case row records
// what each step made, so a run that is interrupted, retried or delivered twice by the queue resumes at the first step
// that is not finished and never makes a second epic, story, link or page. Pure of Forge: everything outside is `CaseDeps`.
import type { AreaResult, CaseState, ReworkCase } from '../engine/types';
import { computeMap } from '../engine/map';
import type { JiraClient } from '../jira/client';
import { ConfluenceProblem, createCasePage, macroSurvived } from '../confluence/client';
import { caseLabel, casePage, caseTitle, epicDescription, epicSummary, storyDescription, type PageStory } from '../confluence/case-content';
import { settingsFor, settingsHash } from '../storage/config';
import type { CaseEventBody } from '../storage/events';
import { createJob, patchJob } from '../storage/jobstate';
import type { Kv } from '../storage/kvs';
import type { Repo } from '../storage/repo';
import { loadSettings } from '../storage/settings';
import { CaseStepError, Deferred, caseProperty, createIssue, epicNameField, explain, findByLabel, issueTypesOf, limited, linkRelates, linkedKeys, putPageLink, relatesType, setDescription, siteBase, trimSummary, write, type IssueTypes } from './case-jira';

/** What `case-consumer` receives. `epicOnly` is set by the case builder; `retry` by a retry of a stopped case. */
export interface CaseJobBody extends CaseEventBody {
  epicOnly?: boolean;
  retry?: boolean;
  /** Make the page even though the case was built without one. */
  retryPage?: boolean;
}

/** What the builder keeps on the case row besides the contract's fields (stored inside the same JSON). */
export type CaseRow = ReworkCase & {
  /** Why the case stopped, for state `failed`. The page step's own reason is `pageError`. */
  buildError?: string;
  /** The state reached before a failure, so a retry resumes there. */
  resumeFrom?: CaseState;
  /** Built without a page on purpose. */
  epicOnly?: boolean;
};

export interface CaseDeps {
  repo: Repo;
  kv: Kv;
  jira(accountId: string): JiraClient;
  confluence(accountId: string): JiraClient;
  now(): string;
  sleep(ms: number): Promise<void>;
  /** Pushes the event again, after a delay in seconds. */
  push(body: CaseJobBody, delaySeconds?: number): Promise<void>;
  newId(): string;
  /** This app's id and environment id, to place the live macro on the page. */
  macro(): { appId: string; envId: string } | undefined;
}

const ORDER: readonly CaseState[] = ['draft', 'epic_created', 'stories_created', 'links_created', 'page_created', 'epic_updated', 'done'];
const rank = (s: CaseState): number => Math.max(0, ORDER.indexOf(s));
const LINKS_PER_STORY = 5;
const LEASE_TTL_S = 1200;
const LEASE_STALE_MS = 3 * 60_000;

export const leaseKey = (caseId: string): string => `lease:case:${caseId}`;

interface CaseLease {
  jobId: string;
  at: string;
}

async function takeLease(deps: CaseDeps, caseId: string, jobId: string): Promise<boolean> {
  const mine: CaseLease = { jobId, at: deps.now() };
  if (await deps.kv.setIfAbsent(leaseKey(caseId), mine, LEASE_TTL_S)) return true;
  const holder = await deps.kv.get<CaseLease>(leaseKey(caseId));
  if (!holder) return deps.kv.setIfAbsent(leaseKey(caseId), mine, LEASE_TTL_S);
  if (Date.parse(deps.now()) - Date.parse(holder.at) >= LEASE_STALE_MS) {
    await deps.kv.set(leaseKey(caseId), mine, LEASE_TTL_S);
    return true;
  }
  return false;
}

/** Fencing: false when another run took the case over. Refreshes the heartbeat. */
async function holdsLease(deps: CaseDeps, caseId: string, jobId: string): Promise<boolean> {
  const holder = await deps.kv.get<CaseLease>(leaseKey(caseId));
  if (!holder || holder.jobId !== jobId) return false;
  await deps.kv.set(leaseKey(caseId), { jobId, at: deps.now() } satisfies CaseLease, LEASE_TTL_S);
  return true;
}

class Fenced extends Error {}
class CaseGone extends Error {}

/** Writes step fields onto the stored case, rebased on whatever version is there now (a sync may have updated the verdict). */
async function save(deps: CaseDeps, caseId: string, patch: Partial<CaseRow>): Promise<CaseRow> {
  for (let i = 0; i < 8; i++) {
    const cur = (await deps.repo.getCase(caseId)) as CaseRow | undefined;
    if (!cur) throw new CaseGone();
    const next: CaseRow = { ...cur, ...patch };
    for (const k of Object.keys(next) as (keyof CaseRow)[]) if (next[k] === undefined) delete next[k];
    const saved = await deps.repo.updateCase(next, cur.version);
    if (saved) return saved as CaseRow;
    await deps.sleep(40 * (i + 1));
  }
  throw new CaseStepError('INTERNAL', 'The case kept changing while it was being saved. Retry in a moment.');
}

/** The numbers of the case's area as the map showed them: the stored snapshot, else computed from the stored facts as of the case's creation. */
export async function areaOfCase(deps: Pick<CaseDeps, 'repo' | 'kv'>, row: ReworkCase): Promise<AreaResult | undefined> {
  const settings = settingsFor(row.dataset, await loadSettings(deps.kv));
  const snap = await deps.repo.getSnapshot(row.dataset, row.plan.periodKey, settingsHash(settings));
  const hit = snap?.areas.find((a) => a.area.id === row.areaId);
  if (hit) return hit;
  const facts = await deps.repo.loadFacts(row.dataset);
  if (!facts.length) return undefined;
  return computeMap(facts, settings, row.plan.periodKey, row.createdAt).areas.find((a) => a.area.id === row.areaId);
}

export type RunOutcome = 'done' | 'page_failed' | 'failed' | 'deferred' | 'dropped';

/** One queue event: runs every step that is not finished. Returns how it ended. */
export async function runCase(deps: CaseDeps, body: CaseJobBody): Promise<RunOutcome> {
  const { jobId, caseId, accountId } = body;
  const job = (patch: Parameters<typeof patchJob>[2]) => patchJob(deps.kv, jobId, { heartbeatAt: deps.now(), ...patch });

  if (!(await deps.repo.getCase(caseId))) {
    await job({ state: 'failed', error: { code: 'INVALID_INPUT', message: 'This case was removed before it could be built.' } });
    return 'dropped';
  }
  if (!(await takeLease(deps, caseId, jobId))) {
    const active = await deps.kv.get<CaseLease>(leaseKey(caseId));
    // A duplicate of the same queue event shares its job id. Only the active consumer may set its status.
    if (active && active.jobId !== jobId) await job({ state: 'done', message: 'Another run is already building this case. It will finish the work.' });
    return 'dropped';
  }

  const epicOnlyRun = body.epicOnly === true;
  let total = 3;
  const progress = async (processed: number, message: string): Promise<void> => {
    if (!(await holdsLease(deps, caseId, jobId))) throw new Fenced();
    await job({ state: 'running', processed, total, message });
  };

  try {
    let row = (await deps.repo.getCase(caseId)) as CaseRow;
    const epicOnly = epicOnlyRun || (row.epicOnly === true && body.retryPage !== true);
    total = epicOnly ? 3 : 5;
    if (row.state === 'failed' || row.buildError || (epicOnly && !row.epicOnly)) {
      row = await save(deps, caseId, { state: row.state === 'failed' ? (row.resumeFrom ?? 'draft') : row.state, buildError: undefined, resumeFrom: undefined, ...(epicOnly ? { epicOnly: true } : {}) });
    }
    if (body.retryPage && row.epicOnly) row = await save(deps, caseId, { epicOnly: undefined });

    const jira = deps.jira(accountId);
    const label = caseLabel(caseId);
    const plan = row.plan;
    let types: IssueTypes | undefined;
    const typesOf = async (): Promise<IssueTypes> => (types ??= await limited(deps, () => issueTypesOf(jira, body.epicProjectKey)));
    let site = (await limited(deps, () => siteBase(jira))) || '';

    // ---- 1. the epic ----
    if (!row.epicKey) {
      await progress(0, 'Creating the epic');
      const t = await typesOf();
      const existing = (await limited(deps, () => findByLabel(jira, label))).find((i) => i.isEpic);
      let key = existing?.key;
      if (!key) {
        const nameField = await limited(deps, () => epicNameField(jira, body.epicProjectKey, t.epic.id));
        const summary = epicSummary(row);
        key = await write(deps, () =>
          createIssue(jira, {
            projectKey: body.epicProjectKey,
            typeId: t.epic.id,
            summary,
            description: epicDescription(row, { siteUrl: site }),
            labels: ['undertow', label],
            ...(nameField ? { epicName: { field: nameField, value: trimSummary(summary) } } : {}),
            properties: [caseProperty(caseId)],
          }).catch((e) => {
            throw explain(e, `creating the epic in ${body.epicProjectKey}`);
          }),
        );
      }
      row = await save(deps, caseId, { state: 'epic_created', epicKey: key });
    }
    const epicKey = row.epicKey as string;

    // ---- 2. the stories ----
    if (row.storyKeys.length < plan.stories.length) {
      await progress(1, 'Creating the stories');
      const t = await typesOf();
      const found = new Map((await limited(deps, () => findByLabel(jira, label))).filter((i) => !i.isEpic).map((i) => [i.summary, i.key]));
      const keys = [...row.storyKeys];
      for (let i = keys.length; i < plan.stories.length; i++) {
        const story = plan.stories[i];
        if (!story) break;
        let key = found.get(trimSummary(story.title));
        if (!key) {
          key = await write(deps, () =>
            createIssue(jira, {
              projectKey: body.epicProjectKey,
              typeId: t.story.id,
              summary: story.title,
              description: storyDescription(row, story, { siteUrl: site, epicKey }),
              labels: ['undertow', label],
              parentKey: epicKey,
            }).catch((e) => {
              throw explain(e, `creating the story “${trimSummary(story.title).slice(0, 60)}”`);
            }),
          );
        }
        keys.push(key);
        row = await save(deps, caseId, { storyKeys: keys });
        await progress(1, `Created story ${keys.length} of ${plan.stories.length}`);
      }
      row = await save(deps, caseId, { state: 'stories_created', storyKeys: keys });
    }

    // ---- 3. the links from each story to the issues it comes from ----
    if (rank(row.state) < rank('links_created')) {
      await progress(2, 'Linking the stories to the issues they come from');
      const type = await limited(deps, () => relatesType(jira));
      if (type) {
        const own = new Set([epicKey, ...row.storyKeys]);
        for (let i = 0; i < plan.stories.length; i++) {
          const from = row.storyKeys[i];
          const story = plan.stories[i];
          if (!from || !story) continue;
          const have = await limited(deps, () => linkedKeys(jira, from));
          const targets = story.receipts.map((r) => r.issueKey).filter((k) => !own.has(k) && !have.has(k)).slice(0, Math.max(0, LINKS_PER_STORY - have.size));
          for (const to of targets) {
            await write(deps, () => linkRelates(jira, type, from, to));
          }
        }
      }
      row = await save(deps, caseId, { state: 'links_created' });
    }

    // ---- 4 and 5. the page, and its link on the epic ----
    if (!epicOnly && !row.pageId) {
      await progress(3, 'Writing the Confluence page');
      const spaceId = body.spaceId ?? '';
      try {
        const area = await areaOfCase(deps, row);
        if (!area) throw new ConfluenceProblem('rejected', 'The numbers this case was built from are no longer stored, so the page cannot be written. Run a new sync and build the case again.');
        const stories: PageStory[] = plan.stories.map((story, i) => ({ key: row.storyKeys[i] ?? '', story })).filter((s) => s.key);
        const macro = deps.macro();
        const { title, adf } = casePage({ row, area, siteUrl: site, epicKey, stories, ...(macro ? { macro } : {}), builtOn: deps.now().slice(0, 10) });
        const confluence = deps.confluence(accountId);
        const made = await limited(deps, () => createCasePage(confluence, { spaceId, title, adf, caseId, builtOn: deps.now().slice(0, 10) }));
        if (macro && !made.adopted) {
          const ok = await macroSurvived(confluence, made.id, 'undertow-case').catch(() => false);
          if (!ok) console.warn(`case ${caseId}: the stored page ${made.id} does not hold the undertow-case macro as written`);
        }
        row = await save(deps, caseId, { state: 'page_created', pageId: made.id, pageUrl: made.url, pageError: undefined });
      } catch (e) {
        if (e instanceof Deferred || e instanceof Fenced || e instanceof CaseGone) throw e;
        const problem =
          e instanceof ConfluenceProblem
            ? e
            : new ConfluenceProblem('not_connected', 'Confluence could not be reached from Undertow. Install Undertow on Confluence too, or choose another space, then retry the page.');
        if (!(e instanceof ConfluenceProblem)) console.error(`case ${caseId}: Confluence call failed`, e instanceof Error ? e.message : e);
        row = await save(deps, caseId, { state: 'done', pageError: problem.message });
        await job({ state: 'done', processed: total, total, message: `The epic and its stories are in Jira. The Confluence page was not created: ${problem.message}` });
        return 'page_failed';
      }
    }
    if (!epicOnly && row.pageId && row.pageUrl && rank(row.state) < rank('epic_updated')) {
      await progress(4, 'Putting the page link on the epic');
      const pageUrl = row.pageUrl;
      const linkRow = row;
      await write(deps, () => setDescription(jira, epicKey, epicDescription(linkRow, { siteUrl: site, pageUrl })).catch((e) => Promise.reject(explain(e, `updating ${epicKey}`))));
      await write(deps, () => putPageLink(jira, epicKey, `undertow-case-page-${caseId}`, pageUrl, caseTitle(linkRow)).catch((e) => Promise.reject(explain(e, `linking the page from ${epicKey}`))));
      row = await save(deps, caseId, { state: 'epic_updated' });
    }

    row = await save(deps, caseId, { state: 'done', pageError: undefined });
    await job({
      state: 'done',
      processed: total,
      total,
      message: epicOnly ? `Epic ${epicKey} and ${row.storyKeys.length} stories are in Jira.` : `Epic ${epicKey}, ${row.storyKeys.length} stories and the Confluence page are ready.`,
    });
    return 'done';
  } catch (e) {
    if (e instanceof Fenced) return 'dropped';
    if (e instanceof CaseGone) {
      await job({ state: 'failed', error: { code: 'INVALID_INPUT', message: 'This case was removed while it was being built.' } });
      return 'dropped';
    }
    if (e instanceof Deferred) {
      const at = new Date(Date.parse(deps.now()) + e.seconds * 1000).toISOString();
      await job({ state: 'waiting_rate_limit', resumeAt: at, message: `Jira is limiting requests, continuing at ${at.slice(11, 16)} UTC` });
      await deps.kv.delete(leaseKey(caseId));
      await deps.push(body, e.seconds);
      return 'deferred';
    }
    const step = e instanceof CaseStepError ? e : explain(e, 'building the case');
    console.error(`case ${caseId} stopped`, e instanceof Error ? e.message : e);
    try {
      const cur = (await deps.repo.getCase(caseId)) as CaseRow | undefined;
      if (cur) await save(deps, caseId, { state: 'failed', resumeFrom: cur.state === 'failed' ? cur.resumeFrom : cur.state, buildError: step.message });
    } catch {
      // the stopped state could not be saved; the job below still tells the person
    }
    await job({ state: 'failed', error: { code: step.code, message: step.message } });
    return 'failed';
  } finally {
    const holder = await deps.kv.get<CaseLease>(leaseKey(caseId));
    if (holder?.jobId === jobId) await deps.kv.delete(leaseKey(caseId));
  }
}

export interface RetryOptions {
  caseId: string;
  accountId: string;
  /** Needed when the epic does not exist yet. */
  epicProjectKey?: string;
  spaceId?: string;
  /** Also make the page for a case that was built without one. */
  withPage?: boolean;
}

/** Starts a new job for a stopped case: the unfinished steps run, finished ones are skipped. Returns the job to watch. */
export async function retryCase(deps: CaseDeps, o: RetryOptions): Promise<{ jobId: string; caseId: string }> {
  const row = (await deps.repo.getCase(o.caseId)) as CaseRow | undefined;
  if (!row) throw new CaseStepError('INVALID_INPUT', 'That case does not exist, or it was removed.');
  const pageMissing = !row.pageId && (!row.epicOnly || o.withPage === true) && row.state === 'done';
  if (row.state !== 'failed' && !pageMissing) throw new CaseStepError('INVALID_INPUT', row.state === 'done' ? 'Nothing is left to retry: the case is complete.' : 'The case is still being built.');
  const epicProjectKey = o.epicProjectKey || row.epicKey?.replace(/-\d+$/, '') || '';
  if (!epicProjectKey) throw new CaseStepError('INVALID_INPUT', 'Choose the Jira project for the epic.');
  const guard = `caseretry:${o.caseId}`;
  if (!(await deps.kv.setIfAbsent(guard, { at: deps.now() }, 60))) throw new CaseStepError('INVALID_INPUT', 'A retry of this case was just started.');
  const jobId = deps.newId();
  await createJob(deps.kv, 'case', row.dataset, deps.now(), jobId);
  const body: CaseJobBody = {
    jobId,
    caseId: o.caseId,
    dataset: row.dataset,
    accountId: o.accountId,
    epicProjectKey,
    retry: true,
    ...(o.spaceId ? { spaceId: o.spaceId } : {}),
    ...(o.withPage || pageMissing ? { retryPage: true } : {}),
  };
  await deps.push(body);
  return { jobId, caseId: o.caseId };
}
