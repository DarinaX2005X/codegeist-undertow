// The Jira calls of the case builder, each safe to run again: a thing is looked for (by the case label, or by what is
// already linked) before it is made, so an interrupted case that resumes never leaves a second epic, story or link.
import { JiraHttpError, JiraRateLimited, must, type JiraClient } from '../jira/client';
import type { AdfDoc } from '../confluence/adf';
import { CASE_PROPERTY } from '../confluence/case-content';

/** Raised when Jira is limiting requests for longer than the consumer should wait in-process; the event is pushed again later. */
export class Deferred extends Error {
  constructor(public readonly seconds: number) {
    super(`Jira asks to wait ${seconds} s`);
    this.name = 'Deferred';
  }
}

/** A step that cannot go on, with what the person can do about it. */
export class CaseStepError extends Error {
  constructor(
    public readonly code: 'FORBIDDEN' | 'INVALID_INPUT' | 'INTERNAL',
    message: string,
  ) {
    super(message);
    this.name = 'CaseStepError';
  }
}

export interface Pace {
  sleep(ms: number): Promise<void>;
}

const WRITE_GAP_MS = 200;
const IN_PROCESS_WAIT_LIMIT_S = 90;
const MAX_WAITS = 4;

/** Runs one Jira call; a 429 waits out a short Retry-After here and a long one is handed back to the queue. */
export async function limited<T>(pace: Pace, fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof JiraRateLimited)) throw e;
      if (e.retryAfterSeconds > IN_PROCESS_WAIT_LIMIT_S || attempt >= MAX_WAITS) throw new Deferred(e.retryAfterSeconds);
      await pace.sleep(e.retryAfterSeconds * 1000);
    }
  }
}

/** A write, then a short pause: well under Jira's 20 writes per 2 seconds on one issue. */
export async function write<T>(pace: Pace, fn: () => Promise<T>): Promise<T> {
  const r = await limited(pace, fn);
  await pace.sleep(WRITE_GAP_MS);
  return r;
}

/** Jira refusals in words a person can act on. */
export function explain(e: unknown, doing: string): CaseStepError {
  if (e instanceof JiraRateLimited || e instanceof Deferred) throw e;
  if (e instanceof CaseStepError) return e;
  if (e instanceof JiraHttpError) {
    if (e.status === 401 || e.status === 403) {
      return new CaseStepError('FORBIDDEN', `Jira did not let you do this (${doing}: HTTP ${e.status}). Ask a project admin for permission, or choose another project, then retry.`);
    }
    if (e.status === 400 || e.status === 404) {
      return new CaseStepError('INVALID_INPUT', `Jira did not accept ${doing}${e.detail ? `: ${e.detail}` : ` (HTTP ${e.status})`}. Check the project chosen for the epic, then retry.`);
    }
    return new CaseStepError('INTERNAL', `Jira answered ${doing} with HTTP ${e.status}. Retry in a few minutes.`);
  }
  return new CaseStepError('INTERNAL', `Stopped while ${doing}: ${e instanceof Error ? e.message : String(e)}`);
}

export interface IssueTypes {
  epic: { id: string; name: string };
  story: { id: string; name: string };
}

interface ProjectDto {
  issueTypes?: { id?: string; name?: string; subtask?: boolean; hierarchyLevel?: number }[];
}

/** The epic type and the story type of the project. Names differ between sites, so the hierarchy level decides. */
export async function issueTypesOf(jira: JiraClient, projectKey: string): Promise<IssueTypes> {
  const p = await must(jira.request<ProjectDto>('GET', `/rest/api/3/project/${encodeURIComponent(projectKey)}`), `reading project ${projectKey}`);
  const types = (p.issueTypes ?? []).filter((t) => t.id && t.name && !t.subtask);
  const epic = types.find((t) => t.hierarchyLevel === 1 && /epic/i.test(t.name ?? '')) ?? types.find((t) => t.hierarchyLevel === 1) ?? types.find((t) => /^epic$/i.test(t.name ?? ''));
  const level0 = types.filter((t) => (t.hierarchyLevel ?? 0) === 0);
  const story = level0.find((t) => /^story$/i.test(t.name ?? '')) ?? level0.find((t) => /^task$/i.test(t.name ?? '')) ?? level0[0];
  if (!epic?.id || !story?.id) {
    throw new CaseStepError('INVALID_INPUT', `Project ${projectKey} has no Epic issue type and a Story or Task type to put under it. Choose another project for the epic, then retry.`);
  }
  return { epic: { id: epic.id, name: epic.name ?? 'Epic' }, story: { id: story.id, name: story.name ?? 'Story' } };
}

interface CreateMeta {
  fields?: { fieldId?: string; key?: string; name?: string }[];
  values?: { fieldId?: string; key?: string; name?: string }[];
}

/** Classic company-managed projects ask for an "Epic Name" on create; find its field id when the screen has it. */
export async function epicNameField(jira: JiraClient, projectKey: string, epicTypeId: string): Promise<string | undefined> {
  try {
    const r = await jira.request<CreateMeta>('GET', `/rest/api/3/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes/${encodeURIComponent(epicTypeId)}`);
    if (!r.ok) return undefined;
    const list = r.data?.fields ?? r.data?.values ?? [];
    const f = list.find((x) => x.name === 'Epic Name');
    return f?.fieldId ?? f?.key;
  } catch (e) {
    if (e instanceof JiraRateLimited) throw e;
    return undefined;
  }
}

export interface FoundIssue {
  key: string;
  summary: string;
  isEpic: boolean;
}

interface SearchDto {
  issues?: { key: string; fields?: { summary?: string; issuetype?: { name?: string; hierarchyLevel?: number } } }[];
}

/** Issues of this case found by their label, which survives a crash between "created" and "recorded". */
export async function findByLabel(jira: JiraClient, label: string): Promise<FoundIssue[]> {
  const r = await jira.request<SearchDto>('POST', '/rest/api/3/search/jql', {
    jql: `labels = "${label.replace(/"/g, '')}" ORDER BY key ASC`,
    fields: ['summary', 'issuetype'],
    maxResults: 50,
  });
  if (!r.ok) return [];
  return (r.data?.issues ?? []).map((i) => ({
    key: i.key,
    summary: i.fields?.summary ?? '',
    isEpic: i.fields?.issuetype?.hierarchyLevel === 1 || /^epic$/i.test(i.fields?.issuetype?.name ?? ''),
  }));
}

export interface CreateIssueArgs {
  projectKey: string;
  typeId: string;
  summary: string;
  description: AdfDoc;
  labels: string[];
  parentKey?: string;
  epicName?: { field: string; value: string };
  properties?: { key: string; value: unknown }[];
}

export const trimSummary = (s: string): string => (s.length > 250 ? `${s.slice(0, 249).trimEnd()}…` : s);

export async function createIssue(jira: JiraClient, a: CreateIssueArgs): Promise<string> {
  const fields: Record<string, unknown> = {
    project: { key: a.projectKey },
    issuetype: { id: a.typeId },
    summary: trimSummary(a.summary),
    description: a.description,
    labels: a.labels,
    ...(a.parentKey ? { parent: { key: a.parentKey } } : {}),
    ...(a.epicName ? { [a.epicName.field]: a.epicName.value } : {}),
  };
  const created = await must(jira.request<{ key?: string }>('POST', '/rest/api/3/issue', { fields, ...(a.properties ? { properties: a.properties } : {}) }), `creating an issue in ${a.projectKey}`);
  if (!created.key) throw new CaseStepError('INTERNAL', `Jira created an issue in ${a.projectKey} but did not say which.`);
  return created.key;
}

export const caseProperty = (caseId: string): { key: string; value: unknown } => ({ key: CASE_PROPERTY, value: { caseId } });

export async function setDescription(jira: JiraClient, key: string, description: AdfDoc): Promise<void> {
  await must(jira.request('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: { description } }), `updating ${key}`);
}

export async function siteBase(jira: JiraClient): Promise<string> {
  const info = await must(jira.request<{ baseUrl?: string }>('GET', '/rest/api/3/serverInfo'), 'reading the site address');
  return (info.baseUrl ?? '').replace(/\/+$/, '');
}

interface LinkTypeDto {
  issueLinkTypes?: { id?: string; name?: string; inward?: string; outward?: string }[];
}

/** The "Relates" link type, or undefined when the site has none (links are then skipped and the case still completes). */
export async function relatesType(jira: JiraClient): Promise<string | undefined> {
  const r = await jira.request<LinkTypeDto>('GET', '/rest/api/3/issueLinkType');
  if (!r.ok) return undefined;
  const types = r.data?.issueLinkTypes ?? [];
  return (types.find((t) => /^relates/i.test(t.name ?? '')) ?? types.find((t) => /relate/i.test(`${t.inward} ${t.outward}`)))?.name;
}

interface IssueLinksDto {
  fields?: { issuelinks?: { outwardIssue?: { key?: string }; inwardIssue?: { key?: string } }[] };
}

/** Keys already linked to this issue, either direction. */
export async function linkedKeys(jira: JiraClient, key: string): Promise<Set<string>> {
  const r = await jira.request<IssueLinksDto>('GET', `/rest/api/3/issue/${encodeURIComponent(key)}?fields=issuelinks`);
  const out = new Set<string>();
  if (!r.ok) return out;
  for (const l of r.data?.fields?.issuelinks ?? []) {
    if (l.outwardIssue?.key) out.add(l.outwardIssue.key);
    if (l.inwardIssue?.key) out.add(l.inwardIssue.key);
  }
  return out;
}

/** Returns false when this one link cannot be made (the other issue is not visible or not linkable); the others go on. */
export async function linkRelates(jira: JiraClient, typeName: string, from: string, to: string): Promise<boolean> {
  const r = await jira.request('POST', '/rest/api/3/issueLink', { type: { name: typeName }, inwardIssue: { key: from }, outwardIssue: { key: to } });
  return r.ok;
}

/** The page link on the epic, as a web link with a fixed global id so repeating it updates the same link. */
export async function putPageLink(jira: JiraClient, epicKey: string, globalId: string, url: string, title: string): Promise<void> {
  await must(
    jira.request('POST', `/rest/api/3/issue/${encodeURIComponent(epicKey)}/remotelink`, {
      globalId,
      object: { url, title, icon: { title: 'Confluence' } },
    }),
    `adding the page link to ${epicKey}`,
  );
}
