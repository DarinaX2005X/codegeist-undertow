// Reading Jira for the sync: one function per REST call, and `readIssuePage`, which turns one search page into
// facts with the least extra traffic (PLAN > Reading a big Jira within Forge limits).
import { must, type JiraClient } from './client';
import { analyseHistory, catalogFrom, doneStatusNames, toCat, toIsoUtc, type History, type StatusCatalog } from './history';
import { hasStoryLikeType, type KindMap } from './kinds';
import { issueToFact, type NormalizeContext, type NormalizedIssue } from './normalize';
import { SEED_PROPERTY, type ChangelogResult, type JiraIssue, type JiraStatus, type JiraWorklog, type SearchPage } from './types';

export const PAGE_SIZE = 100;
export const BASE_FIELDS = [
  'summary',
  'issuetype',
  'status',
  'project',
  'components',
  'labels',
  'parent',
  'created',
  'resolutiondate',
  'assignee',
  'timespent',
  'worklog',
  'issuelinks',
] as const;

const enc = encodeURIComponent;

/** JQL string literal: quoted, with quotes and backslashes escaped. */
export function jqlString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// ---------- one-off facts about the site ----------

export interface SiteInfo {
  siteUrl: string;
  /** Offset of the reading user's time zone from UTC in minutes, now (UTC when Jira does not say). */
  utcOffsetMinutes: number;
  accountId?: string;
}

/** Minutes east of UTC for an IANA zone at an instant; 0 for an unknown zone. */
export function zoneOffsetMinutes(zone: string | undefined, at: Date): number {
  if (!zone) return 0;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at);
    const v = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0);
    const asUtc = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'), v('second'));
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
  } catch {
    return 0;
  }
}

export async function loadSiteInfo(jira: JiraClient, now: Date): Promise<SiteInfo> {
  const info = await must(jira.request<{ baseUrl?: string }>('GET', '/rest/api/3/serverInfo'), 'Reading the Jira site address');
  const me = await jira.request<{ timeZone?: string; accountId?: string }>('GET', '/rest/api/3/myself');
  return {
    siteUrl: (info.baseUrl ?? '').replace(/\/+$/, ''),
    utcOffsetMinutes: zoneOffsetMinutes(me.ok ? me.data.timeZone : undefined, now),
    ...(me.ok && me.data.accountId ? { accountId: me.data.accountId } : {}),
  };
}

interface FieldInfo {
  id: string;
  name?: string;
  custom?: boolean;
  schema?: { custom?: string };
}

/** Story points and classic Epic Link live in custom fields whose ids differ per site. */
export async function discoverFields(jira: JiraClient): Promise<{ storyPointsField?: string; epicLinkField?: string }> {
  const r = await jira.request<FieldInfo[]>('GET', '/rest/api/3/field');
  if (!r.ok || !Array.isArray(r.data)) return {};
  const byName = (n: string): FieldInfo | undefined => r.data.find((f) => f.custom && (f.name ?? '').trim().toLowerCase() === n);
  const points = byName('story point estimate') ?? byName('story points');
  const epic = r.data.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-epic-link') ?? byName('epic link');
  return { ...(points ? { storyPointsField: points.id } : {}), ...(epic ? { epicLinkField: epic.id } : {}) };
}

export async function loadStatusCatalog(jira: JiraClient): Promise<{ catalog: StatusCatalog; names: string[] }> {
  const list = await must(jira.request<JiraStatus[]>('GET', '/rest/api/3/status'), 'Reading the Jira statuses');
  return { catalog: catalogFrom(list), names: list.map((s) => s.name ?? '').filter(Boolean) };
}

/** Projects whose Tasks are the features: they have no Story-like issue type. */
export async function projectsWhereTaskIsFeature(jira: JiraClient, keys: readonly string[], kindMap: KindMap): Promise<string[]> {
  const out: string[] = [];
  for (const key of keys) {
    const r = await jira.request<{ issueTypes?: { name?: string }[] }>('GET', `/rest/api/3/project/${enc(key)}`);
    if (!r.ok) continue;
    const names = (r.data.issueTypes ?? []).map((t) => t.name ?? '');
    if (names.length && !hasStoryLikeType(names, kindMap)) out.push(key);
  }
  return out;
}

// ---------- searching ----------

export async function searchIssues(jira: JiraClient, jql: string, nextPageToken: string | undefined, extraFields: readonly string[], maxResults = PAGE_SIZE): Promise<SearchPage> {
  return must(
    jira.request<SearchPage>('POST', '/rest/api/3/search/jql', {
      jql,
      maxResults,
      fields: [...BASE_FIELDS, ...extraFields],
      properties: [SEED_PROPERTY],
      ...(nextPageToken ? { nextPageToken } : {}),
    }),
    'Searching Jira issues',
  );
}

export async function countIssues(jira: JiraClient, jql: string): Promise<number | undefined> {
  const r = await jira.request<{ count?: number }>('POST', '/rest/api/3/search/approximate-count', { jql });
  return r.ok && typeof r.data.count === 'number' ? r.data.count : undefined;
}

/** Worklogs the search result cut off (it embeds at most 20 per issue). */
export async function worklogOverflow(jira: JiraClient, issueId: string, startedAfterMs: number): Promise<JiraWorklog[]> {
  const out: JiraWorklog[] = [];
  let startAt = 0;
  for (let guard = 0; guard < 50; guard++) {
    const page = await must(
      jira.request<{ worklogs?: JiraWorklog[]; total?: number }>('GET', `/rest/api/3/issue/${enc(issueId)}/worklog?startedAfter=${startedAfterMs}&startAt=${startAt}&maxResults=1000`),
      `Reading the worklogs of issue ${issueId}`,
    );
    const got = page.worklogs ?? [];
    out.push(...got);
    startAt += got.length;
    if (!got.length || startAt >= (page.total ?? 0)) break;
  }
  return out;
}

/** Of these issue ids, the ones that ever moved out of a done status (a reopen). One cheap search per page. */
export async function findReopenedIds(jira: JiraClient, issueIds: readonly string[], doneNames: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  if (!issueIds.length || !doneNames.length) return found;
  const changed = doneNames.map((n) => `status CHANGED FROM ${jqlString(n)}`).join(' OR ');
  const jql = `id in (${issueIds.map((i) => (/^\d+$/.test(i) ? i : '0')).join(',')}) AND (${changed})`;
  let token: string | undefined;
  for (let guard = 0; guard < 5; guard++) {
    const page = await must(jira.request<SearchPage>('POST', '/rest/api/3/search/jql', { jql, maxResults: PAGE_SIZE, fields: ['summary'], ...(token ? { nextPageToken: token } : {}) }), 'Finding reopened issues');
    for (const i of page.issues ?? []) found.add(i.id);
    token = page.nextPageToken;
    if (!token) break;
  }
  return found;
}

/** Status and assignee changes of up to 1,000 issues per call. */
export async function bulkChangelog(jira: JiraClient, issueIds: readonly string[]): Promise<Map<string, ChangelogResult['changeHistories']>> {
  const out = new Map<string, ChangelogResult['changeHistories']>();
  for (let i = 0; i < issueIds.length; i += 1000) {
    const chunk = issueIds.slice(i, i + 1000);
    let token: string | undefined;
    for (let guard = 0; guard < 50; guard++) {
      const page = await must(
        jira.request<{ issueChangeLogs?: ChangelogResult[]; nextPageToken?: string }>('POST', '/rest/api/3/changelog/bulkfetch', {
          issueIdsOrKeys: chunk,
          fieldIds: ['status', 'assignee'],
          maxResults: 1000,
          ...(token ? { nextPageToken: token } : {}),
        }),
        'Reading status history',
      );
      for (const log of page.issueChangeLogs ?? []) {
        const list = out.get(log.issueId) ?? [];
        list.push(...(log.changeHistories ?? []));
        out.set(log.issueId, list);
      }
      token = page.nextPageToken;
      if (!token) break;
    }
  }
  return out;
}

// ---------- one page of issues -> facts ----------

export interface PageEnv {
  ctx: NormalizeContext;
  catalog: StatusCatalog;
  statusNames: readonly string[];
  /** Overflow worklogs older than this are not fetched (the lookback). */
  startedAfterMs: number;
}

export interface PageResult {
  items: NormalizedIssue[];
  /** Epic keys referenced by these issues, for the sync to complete the area names. */
  epicKeys: string[];
}

export async function readIssuePage(jira: JiraClient, issues: readonly JiraIssue[], env: PageEnv): Promise<PageResult> {
  // 1. complete worklog lists
  const worklogsOf = new Map<string, JiraWorklog[]>();
  for (const issue of issues) {
    const wl = issue.fields.worklog;
    let list = [...(wl?.worklogs ?? [])];
    if ((wl?.total ?? list.length) > list.length) list = await worklogOverflow(jira, issue.id, env.startedAfterMs);
    worklogsOf.set(issue.id, list);
  }
  // 2. which issues need status history: no worklogs (estimate), done without a resolution date, or ever reopened
  const probe = issues.map((i) => issueToFact(i, worklogsOf.get(i.id) ?? [], env.ctx));
  const need = new Set<string>();
  probe.forEach((p, n) => {
    const issue = issues[n];
    if (issue && p.needsHistory) need.add(issue.id);
  });
  const doneNames = doneStatusNames(env.catalog, env.statusNames);
  const unseeded = issues.filter((i) => !i.properties?.[SEED_PROPERTY]).map((i) => i.id);
  for (const id of await findReopenedIds(jira, unseeded, doneNames)) need.add(id);

  const histories = need.size ? await bulkChangelog(jira, [...need]) : new Map<string, ChangelogResult['changeHistories']>();

  // 3. facts, now with history where it was fetched
  const items: NormalizedIssue[] = [];
  const epicKeys = new Set<string>();
  issues.forEach((issue) => {
    let history: History | undefined;
    if (need.has(issue.id)) {
      const cat = toCat(issue.fields.status?.statusCategory?.key) ?? 'new';
      history = analyseHistory(histories.get(issue.id) ?? [], env.catalog, {
        currentCat: cat,
        currentAssigneeId: issue.fields.assignee?.accountId,
        createdAt: issue.fields.created ? toIsoUtc(issue.fields.created) : new Date(0).toISOString(),
      });
    }
    const n = issueToFact(issue, worklogsOf.get(issue.id) ?? [], env.ctx, history);
    items.push(n);
    if (n.fact.epicKey) epicKeys.add(n.fact.epicKey);
  });
  return { items, epicKeys: [...epicKeys].sort() };
}
