// What a choice of projects and lookback would analyse: counts only (approximate-count), plus one page of labels.
// Read as the viewer, about 25 requests at most, so the settings screen can show which issue types catch the work.
import type { ScopePreview } from '../api/contract';
import { MAX_ISSUES } from '../storage/events';
import type { JiraClient } from './client';
import { countIssues, jqlString } from './read';
import type { SearchPage } from './types';

const MAX_TYPES = 12;

export async function previewScope(jira: JiraClient, projectKeys: readonly string[], lookbackDays: number): Promise<ScopePreview> {
  const base = `project in (${projectKeys.map(jqlString).join(', ')}) AND updated >= -${lookbackDays}d`;
  const count = async (extra = ''): Promise<number> => (await countIssues(jira, extra ? `${base} AND ${extra}` : base)) ?? 0;

  const issues = await count();
  const typeNames = new Set<string>();
  for (const key of projectKeys) {
    const r = await jira.request<{ issueTypes?: { name?: string }[] }>('GET', `/rest/api/3/project/${encodeURIComponent(key)}`);
    if (r.ok) for (const t of r.data.issueTypes ?? []) if (t.name) typeNames.add(t.name);
  }
  const types: ScopePreview['types'] = [];
  for (const name of [...typeNames].sort().slice(0, MAX_TYPES)) {
    const n = await count(`issuetype = ${jqlString(name)}`);
    if (n > 0) types.push({ name, count: n });
  }
  types.sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));

  const withComponent = await count('component is not EMPTY');
  const withEpic = await count('parent is not EMPTY');
  const withWorklogs = await count('timespent > 0');
  const withStatusHistory = await count('status CHANGED');

  const tally = new Map<string, number>();
  const r = await jira.request<SearchPage>('POST', '/rest/api/3/search/jql', { jql: base, maxResults: 100, fields: ['labels'] });
  const page = r.ok ? r.data : undefined;
  for (const i of page?.issues ?? []) for (const l of (i.fields as { labels?: string[] }).labels ?? []) tally.set(l, (tally.get(l) ?? 0) + 1);
  const labels = [...tally].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1)).slice(0, 30);

  return { issues, capped: issues > MAX_ISSUES, cap: MAX_ISSUES, types, labels, components: { withComponent, withEpic }, withWorklogs, withStatusHistory };
}
