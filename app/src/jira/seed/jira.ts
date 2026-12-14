// The Jira calls the seeder makes, one function each, all through the `JiraClient` interface so tests answer them from
// a simulated site. `pacedClient` wraps any client: a few calls in flight at once (one issue is only ever worked on by
// one worker, which keeps every issue far under Jira's 20 writes per 2 seconds), and a 429 or 503 makes every worker
// wait the Retry-After before the same request is sent again.
import { JiraHttpError, JiraRateLimited, must, type JiraClient, type JiraResult } from '../client';
import { SEED_PROPERTY, type PlannedIssue, type PlannedLink, type PlannedWorklog, type SeedPropertyValue, type TypeRole } from './plan';

const enc = encodeURIComponent;

/** The seeder cannot go on and says why, in words for the person who clicked. */
export class SeedFailure extends Error {
  constructor(
    public readonly code: 'FORBIDDEN' | 'INVALID_INPUT' | 'INTERNAL',
    message: string,
  ) {
    super(message);
    this.name = 'SeedFailure';
  }
}

/** Jira asked for a longer break than is worth waiting for inside one event: the event ends and continues later. */
export class SeedPause extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super(`Jira is limiting requests; continue in ${retryAfterSeconds} s`);
    this.name = 'SeedPause';
  }
}

export interface PaceOptions {
  concurrency: number;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** Longest Retry-After waited out inside the event; a longer one ends the event with a SeedPause. */
  maxInlineWaitMs: number;
  /** Retries of one request after rate limits before giving up the event. */
  maxRetries?: number;
}

export function pacedClient(base: JiraClient, o: PaceOptions): JiraClient {
  let active = 0;
  const waiting: (() => void)[] = [];
  let blockedUntil = 0;
  const maxRetries = o.maxRetries ?? 5;
  const acquire = async (): Promise<void> => {
    if (active < o.concurrency) {
      active++;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve)); // the slot is handed over, `active` stays
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else active--;
  };
  return {
    async request<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<JiraResult<T>> {
      await acquire();
      try {
        for (let attempt = 0; ; attempt++) {
          const wait = blockedUntil - o.now();
          if (wait > 0) await o.sleep(wait);
          try {
            return await base.request<T>(method, path, body);
          } catch (e) {
            if (!(e instanceof JiraRateLimited)) throw e;
            if (attempt >= maxRetries || e.retryAfterSeconds * 1000 > o.maxInlineWaitMs) throw new SeedPause(e.retryAfterSeconds);
            blockedUntil = Math.max(blockedUntil, o.now() + e.retryAfterSeconds * 1000);
          }
        }
      } finally {
        release();
      }
    },
  };
}

/** Runs `worker` over `items` with at most `n` in flight. Stops taking new items when `stop()` is true or a worker failed. */
export async function runPool<T>(items: readonly T[], n: number, worker: (item: T) => Promise<void>, stop: () => boolean = () => false): Promise<{ done: T[]; error?: unknown }> {
  const done: T[] = [];
  let next = 0;
  let error: unknown;
  let failed = false;
  const lane = async (): Promise<void> => {
    while (!failed && !stop()) {
      const i = next++;
      const item = items[i];
      if (i >= items.length || item === undefined) return;
      try {
        await worker(item);
        done.push(item);
      } catch (e) {
        if (!failed) error = e;
        failed = true;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, Math.max(1, items.length)) }, lane));
  return { done, ...(failed ? { error } : {}) };
}

// ---------- reading the site and the project ----------

export interface ViewerInfo {
  accountId: string;
  timeZone?: string;
  siteUrl: string;
}

export async function readViewer(jira: JiraClient): Promise<ViewerInfo> {
  const me = await must(jira.request<{ accountId?: string; timeZone?: string }>('GET', '/rest/api/3/myself'), 'Reading who is seeding');
  const info = await must(jira.request<{ baseUrl?: string }>('GET', '/rest/api/3/serverInfo'), 'Reading the Jira site address');
  if (!me.accountId) throw new SeedFailure('FORBIDDEN', 'Jira did not say who is asking. Open Undertow from Jira while signed in.');
  return { accountId: me.accountId, ...(me.timeZone ? { timeZone: me.timeZone } : {}), siteUrl: (info.baseUrl ?? '').replace(/\/+$/, '') };
}

/** Worklogs need time tracking; turn it on when it is off and the person may. */
export async function ensureTimeTracking(jira: JiraClient): Promise<void> {
  const cfg = await jira.request<{ timeTrackingEnabled?: boolean }>('GET', '/rest/api/3/configuration');
  if (cfg.ok && cfg.data.timeTrackingEnabled !== false) return;
  if (!cfg.ok) return; // cannot tell: the first worklog tells
  await jira.request('PUT', '/rest/api/3/configuration/timetracking', { key: 'JIRA', name: 'JIRA provided time tracking' });
  const again = await jira.request<{ timeTrackingEnabled?: boolean }>('GET', '/rest/api/3/configuration');
  if (again.ok && again.data.timeTrackingEnabled === false) {
    throw new SeedFailure('INVALID_INPUT', 'Time tracking is switched off on this Jira site, and the sample is made of logged work. Turn on time tracking in Jira settings (Issues, Time tracking), then try again.');
  }
}

// ---------- the project ----------

const PROJECT_TEMPLATE = 'com.pyxis.greenhopper.jira:gh-simplified-agility-kanban';

export interface CreatedProject {
  key: string;
  id: string;
}

/** Candidate keys: the wanted one first, then the next free ones. */
export function candidateKeys(first: string): string[] {
  return [first, ...Array.from({ length: 8 }, (_, n) => `${first}${n + 2}`), ...'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('').map((c) => `${first.slice(0, 3)}${c}`)];
}

export async function createProject(jira: JiraClient, o: { firstKey: string; name: string; description: string; leadAccountId: string }): Promise<CreatedProject> {
  let lastDetail = '';
  for (const key of candidateKeys(o.firstKey)) {
    const exists = await jira.request('GET', `/rest/api/3/project/${enc(key)}`);
    if (exists.ok) continue; // taken: the next key
    const name = key === o.firstKey ? o.name : `${o.name} ${key}`;
    const r = await jira.request<{ id?: string; key?: string; errors?: Record<string, string>; errorMessages?: string[] }>('POST', '/rest/api/3/project', {
      key,
      name,
      description: o.description,
      projectTypeKey: 'software',
      projectTemplateKey: PROJECT_TEMPLATE,
      leadAccountId: o.leadAccountId,
      assigneeType: 'UNASSIGNED',
    });
    if (r.ok && r.data.id) return { key: r.data.key ?? key, id: String(r.data.id) };
    if (r.status === 401 || r.status === 403) throw new SeedFailure('FORBIDDEN', 'Jira did not let you create a project. Creating the sample project needs a Jira administrator.');
    const errors = r.data.errors ?? {};
    lastDetail = [...Object.values(errors), ...(r.data.errorMessages ?? [])].join('; ');
    if (r.status === 400 && (errors.projectKey || errors.projectName)) continue; // key or name taken (a trashed project keeps its key)
    throw new SeedFailure('INTERNAL', `Jira could not create the sample project (HTTP ${r.status}${lastDetail ? `: ${lastDetail}` : ''}).`);
  }
  throw new SeedFailure('INTERNAL', `Jira had no free project key to give the sample project${lastDetail ? ` (${lastDetail})` : ''}.`);
}

export async function createComponents(jira: JiraClient, projectKey: string, components: readonly { name: string; description: string }[]): Promise<void> {
  const have = await jira.request<{ name?: string }[]>('GET', `/rest/api/3/project/${enc(projectKey)}/components`);
  const names = new Set((have.ok && Array.isArray(have.data) ? have.data : []).map((c) => (c.name ?? '').toLowerCase()));
  for (const c of components) {
    if (names.has(c.name.toLowerCase())) continue;
    await must(jira.request('POST', '/rest/api/3/component', { name: c.name, description: c.description, project: projectKey }), `Creating the component ${c.name}`);
  }
}

export type TypeIds = Record<TypeRole, string>;

interface ProjectDetail {
  id?: string;
  issueTypes?: { id?: string; name?: string; subtask?: boolean; hierarchyLevel?: number }[];
}

export async function readIssueTypes(jira: JiraClient, projectKey: string): Promise<TypeIds> {
  const p = await must(jira.request<ProjectDetail>('GET', `/rest/api/3/project/${enc(projectKey)}`), 'Reading the issue types of the sample project');
  const types = (p.issueTypes ?? []).filter((t): t is { id: string; name?: string; subtask?: boolean; hierarchyLevel?: number } => !!t.id);
  const named = (n: string): string | undefined => types.find((t) => !t.subtask && (t.name ?? '').toLowerCase() === n)?.id;
  const epic = types.find((t) => !t.subtask && ((t.name ?? '').toLowerCase() === 'epic' || t.hierarchyLevel === 1))?.id;
  const subtask = types.find((t) => t.subtask)?.id;
  const bug = named('bug');
  const task = named('task') ?? named('story');
  const story = named('story') ?? named('task');
  if (!epic || !subtask || !bug || !task || !story) {
    throw new SeedFailure('INVALID_INPUT', `The new project is missing an issue type the sample needs (${[!epic && 'Epic', !story && 'Story', !task && 'Task', !bug && 'Bug', !subtask && 'Sub-task'].filter(Boolean).join(', ')}). Create the sample with a software project template that has them.`);
  }
  return { epic, story, task, bug, subtask };
}

export type DeferredField = 'labels' | 'components' | 'parent' | 'description';
const CHECKED: DeferredField[] = ['labels', 'components', 'parent', 'description'];

/** Fields that are not on the create screen of a type: they are set by an edit with `overrideScreenSecurity` instead. */
export async function readDeferredFields(jira: JiraClient, projectKey: string, ids: TypeIds): Promise<Record<TypeRole, DeferredField[]>> {
  const out = { epic: [], story: [], task: [], bug: [], subtask: [] } as Record<TypeRole, DeferredField[]>;
  for (const role of Object.keys(out) as TypeRole[]) {
    const r = await jira.request<{ fields?: { fieldId?: string; key?: string }[]; values?: { fieldId?: string; key?: string }[] }>('GET', `/rest/api/3/issue/createmeta/${enc(projectKey)}/issuetypes/${enc(ids[role])}`);
    if (!r.ok) continue; // cannot tell: try the create and let Jira answer
    const list = r.data.fields ?? r.data.values;
    if (!Array.isArray(list)) continue;
    const present = new Set(list.map((f) => f.fieldId ?? f.key));
    out[role] = CHECKED.filter((f) => !present.has(f));
  }
  return out;
}

// ---------- issues ----------

export interface CreatePayloadContext {
  projectKey: string;
  typeIds: TypeIds;
  deferred: Record<TypeRole, DeferredField[]>;
  /** Jira key of the parent, when the parent is already created. */
  parentKey?: string;
  /** Put the property in the create call (false after a probe showed the bulk create drops them). */
  inlineProperty: boolean;
}

export function createPayload(p: PlannedIssue, c: CreatePayloadContext): { fields: Record<string, unknown>; properties?: { key: string; value: unknown }[] } {
  const skip = new Set(c.deferred[p.role]);
  const fields: Record<string, unknown> = {
    project: { key: c.projectKey },
    issuetype: { id: c.typeIds[p.role] },
    summary: p.summary,
  };
  if (!skip.has('description')) fields.description = p.description;
  if (!skip.has('components') && p.components.length) fields.components = p.components.map((name) => ({ name }));
  if (!skip.has('labels') && p.labels.length) fields.labels = p.labels;
  if (!skip.has('parent') && c.parentKey) fields.parent = { key: c.parentKey };
  return { fields, ...(c.inlineProperty ? { properties: [{ key: SEED_PROPERTY, value: p.property }] } : {}) };
}

export interface BulkResult {
  created: { index: number; id: string; key: string }[];
  failed: { index: number; message: string }[];
}

export async function bulkCreate(jira: JiraClient, payloads: readonly unknown[]): Promise<BulkResult> {
  type ElementError = { failedElementNumber?: number | null; elementErrors?: { errorMessages?: string[]; errors?: Record<string, string> } };
  // `errors` is a list of element errors on a partial success, and a field-to-message map when the whole request is refused
  const r = await jira.request<{ issues?: { id?: string; key?: string }[]; errors?: ElementError[] | Record<string, string>; errorMessages?: string[] }>('POST', '/rest/api/3/issue/bulk', { issueUpdates: payloads });
  const elementErrors: ElementError[] = Array.isArray(r.data.errors) ? r.data.errors : [];
  if (!r.ok && r.status !== 201) {
    const detail = [...(r.data.errorMessages ?? []), ...(Array.isArray(r.data.errors) ? [] : Object.values(r.data.errors ?? {}))].join('; ');
    if (r.status === 401 || r.status === 403) throw new SeedFailure('FORBIDDEN', 'Jira did not let Undertow create issues as you in the sample project.');
    throw new JiraHttpError(r.status, 'Creating the sample issues', detail);
  }
  const failed = elementErrors.map((e) => ({
    index: e.failedElementNumber ?? -1,
    message: [...(e.elementErrors?.errorMessages ?? []), ...Object.values(e.elementErrors?.errors ?? {})].join('; ') || 'Jira refused the issue',
  }));
  const failedAt = new Set(failed.map((f) => f.index));
  // Jira returns the created issues in request order, without the failed ones
  const okIndexes = payloads.map((_, n) => n).filter((n) => !failedAt.has(n));
  const created = (r.data.issues ?? []).map((i, n) => ({ index: okIndexes[n] ?? n, id: String(i.id ?? ''), key: String(i.key ?? '') })).filter((i) => i.id && i.key);
  return { created, failed };
}

export async function putProperty(jira: JiraClient, issueId: string, value: SeedPropertyValue): Promise<void> {
  await must(jira.request('PUT', `/rest/api/3/issue/${enc(issueId)}/properties/${SEED_PROPERTY}`, value), `Saving the sample dates of issue ${issueId}`);
}

export async function hasProperty(jira: JiraClient, issueId: string): Promise<boolean> {
  const r = await jira.request('GET', `/rest/api/3/issue/${enc(issueId)}/properties/${SEED_PROPERTY}`);
  return r.ok;
}

/** Sets fields a create screen did not take. Needs the person to be an administrator (overrideScreenSecurity). */
export async function editFields(jira: JiraClient, issueId: string, fields: Record<string, unknown>): Promise<void> {
  await must(jira.request('PUT', `/rest/api/3/issue/${enc(issueId)}?overrideScreenSecurity=true&notifyUsers=false`, { fields }), `Setting fields of issue ${issueId}`);
}

export async function addWorklog(jira: JiraClient, issueId: string, w: PlannedWorklog): Promise<void> {
  const r = await jira.request<{ errorMessages?: string[]; errors?: Record<string, string> }>('POST', `/rest/api/3/issue/${enc(issueId)}/worklog?notifyUsers=false&adjustEstimate=leave`, {
    started: w.started,
    timeSpentSeconds: w.seconds,
    comment: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `Sample data: logged by ${w.person}.` }] }] },
  });
  if (r.ok) return;
  const detail = [...(r.data.errorMessages ?? []), ...Object.values(r.data.errors ?? {})].join('; ');
  if (r.status === 403 || /time ?tracking/i.test(detail)) throw new SeedFailure('INVALID_INPUT', `Jira did not accept work logged on the sample issues${detail ? ` (${detail})` : ''}. Check that time tracking is on and that you may log work in the sample project.`);
  throw new JiraHttpError(r.status, `Logging work on issue ${issueId}`, detail);
}

export interface ExistingWork {
  worklogs: { started: string; seconds: number }[];
  statusChanges: number;
  statusCategory: string;
  linkedIds: string[];
  parentKey?: string;
}

/** What an issue already has: used after an interruption, to carry on without doing anything twice. */
export async function readExisting(jira: JiraClient, issueId: string): Promise<ExistingWork> {
  const issue = await must(
    jira.request<{ fields?: { status?: { statusCategory?: { key?: string } }; issuelinks?: { inwardIssue?: { id?: string }; outwardIssue?: { id?: string } }[]; parent?: { key?: string } } }>('GET', `/rest/api/3/issue/${enc(issueId)}?fields=status,issuelinks,parent`),
    `Reading issue ${issueId}`,
  );
  const worklogs: ExistingWork['worklogs'] = [];
  for (let startAt = 0, guard = 0; guard < 20; guard++) {
    const page = await must(jira.request<{ worklogs?: { started?: string; timeSpentSeconds?: number }[]; total?: number }>('GET', `/rest/api/3/issue/${enc(issueId)}/worklog?startAt=${startAt}&maxResults=1000`), `Reading the worklogs of issue ${issueId}`);
    const got = page.worklogs ?? [];
    for (const w of got) if (w.started) worklogs.push({ started: new Date(w.started.replace(/([+-]\d{2})(\d{2})$/, '$1:$2')).toISOString(), seconds: w.timeSpentSeconds ?? 0 });
    startAt += got.length;
    if (!got.length || startAt >= (page.total ?? 0)) break;
  }
  let statusChanges = 0;
  for (let startAt = 0, guard = 0; guard < 20; guard++) {
    const page = await must(jira.request<{ values?: { items?: { field?: string; fieldId?: string }[] }[]; total?: number; isLast?: boolean }>('GET', `/rest/api/3/issue/${enc(issueId)}/changelog?startAt=${startAt}&maxResults=100`), `Reading the history of issue ${issueId}`);
    const got = page.values ?? [];
    for (const h of got) if ((h.items ?? []).some((i) => (i.fieldId ?? i.field ?? '').toLowerCase() === 'status')) statusChanges++;
    startAt += got.length;
    if (!got.length || page.isLast || startAt >= (page.total ?? 0)) break;
  }
  const links = issue.fields?.issuelinks ?? [];
  return {
    worklogs,
    statusChanges,
    statusCategory: issue.fields?.status?.statusCategory?.key ?? 'new',
    linkedIds: links.map((l) => l.inwardIssue?.id ?? l.outwardIssue?.id ?? '').filter(Boolean),
    ...(issue.fields?.parent?.key ? { parentKey: issue.fields.parent.key } : {}),
  };
}

// ---------- transitions ----------

type Cat = 'new' | 'indeterminate' | 'done';

/** Finds and uses the workflow transitions between status categories; ids are learnt from the first issues and reused. */
export class Transitions {
  private readonly ids = new Map<string, string>();
  constructor(private readonly jira: JiraClient) {}

  async go(issueId: string, from: Cat, to: Cat): Promise<void> {
    for (let attempt = 0; attempt < 2; attempt++) {
      let id = this.ids.get(`${from}>${to}`);
      if (!id || attempt > 0) {
        await this.learn(issueId, from);
        id = this.ids.get(`${from}>${to}`);
      }
      if (!id) throw new SeedFailure('INVALID_INPUT', `The sample project's workflow has no way from ${from === 'new' ? 'To Do' : from === 'done' ? 'Done' : 'In Progress'} to ${to === 'new' ? 'To Do' : to === 'done' ? 'Done' : 'In Progress'}. Use a project with the simple To Do, In Progress, Done workflow.`);
      const r = await this.jira.request('POST', `/rest/api/3/issue/${enc(issueId)}/transitions`, { transition: { id } });
      if (r.ok) return;
      if (r.status !== 400 && r.status !== 404) throw new JiraHttpError(r.status, `Moving issue ${issueId}`, '');
      this.ids.delete(`${from}>${to}`);
    }
    throw new JiraHttpError(400, `Moving issue ${issueId}`, 'the transition was not accepted');
  }

  private async learn(issueId: string, from: Cat): Promise<void> {
    const r = await must(this.jira.request<{ transitions?: { id?: string; to?: { statusCategory?: { key?: string } } }[] }>('GET', `/rest/api/3/issue/${enc(issueId)}/transitions`), `Reading the transitions of issue ${issueId}`);
    for (const t of r.transitions ?? []) {
      const cat = t.to?.statusCategory?.key;
      if (t.id && (cat === 'new' || cat === 'indeterminate' || cat === 'done') && !this.ids.has(`${from}>${cat}`)) this.ids.set(`${from}>${cat}`, t.id);
    }
  }
}

// ---------- links, reading back, removal ----------

export async function createLink(jira: JiraClient, fromKey: string, toKey: string): Promise<void> {
  await must(jira.request('POST', '/rest/api/3/issueLink', { type: { name: 'Relates' }, outwardIssue: { key: fromKey }, inwardIssue: { key: toKey } }), `Linking ${fromKey} to ${toKey}`);
}

export interface FoundIssue {
  id: string;
  key: string;
  sampleId?: string;
}

/** Every issue of the project with its sample id (from the issue property): how an interrupted run finds what it created. */
export async function listProjectIssues(jira: JiraClient, projectKey: string): Promise<FoundIssue[]> {
  const out: FoundIssue[] = [];
  let token: string | undefined;
  for (let guard = 0; guard < 100; guard++) {
    const page = await must(
      jira.request<{ issues?: { id: string; key: string; properties?: Record<string, { sampleId?: string } | undefined> }[]; nextPageToken?: string }>('POST', '/rest/api/3/search/jql', {
        jql: `project = "${projectKey}" ORDER BY key ASC`,
        maxResults: 100,
        fields: ['summary'],
        properties: [SEED_PROPERTY],
        ...(token ? { nextPageToken: token } : {}),
      }),
      'Finding the issues already in the sample project',
    );
    for (const i of page.issues ?? []) {
      const sampleId = i.properties?.[SEED_PROPERTY]?.sampleId;
      out.push({ id: String(i.id), key: i.key, ...(sampleId ? { sampleId } : {}) });
    }
    token = page.nextPageToken;
    if (!token) break;
  }
  return out;
}

/** Moves the project to the Jira trash (recoverable for 60 days). A project that is already gone counts as removed. */
export async function trashProject(jira: JiraClient, projectKey: string): Promise<'trashed' | 'gone'> {
  const r = await jira.request('DELETE', `/rest/api/3/project/${enc(projectKey)}?enableUndo=true`);
  if (r.ok) return 'trashed';
  if (r.status === 404) return 'gone';
  if (r.status === 401 || r.status === 403) throw new SeedFailure('FORBIDDEN', 'Jira did not let you remove the sample project. Removing a project needs a Jira administrator.');
  throw new SeedFailure('INTERNAL', `Jira could not move the sample project to the trash (HTTP ${r.status}).`);
}

/** Whether the project still exists and is not in the trash. */
export async function projectExists(jira: JiraClient, projectKey: string): Promise<boolean> {
  const r = await jira.request<{ archived?: boolean; deleted?: boolean }>('GET', `/rest/api/3/project/${enc(projectKey)}`);
  return r.ok && r.data.deleted !== true;
}

export type { PlannedLink };
