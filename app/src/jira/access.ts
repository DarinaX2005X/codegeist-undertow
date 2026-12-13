// What the viewer may see and choose: browse permission per project, Jira admin, the projects and spaces they can
// pick. All calls run as the viewer, so Jira and Confluence permissions hold.
import type { ProjectInfo, SpaceInfo } from '../api/contract';
import type { JiraClient } from './client';

const enc = encodeURIComponent;

interface PermissionsReply {
  permissions?: Record<string, { havePermission?: boolean }>;
}

/** Which of these projects the viewer cannot browse. An unreadable answer counts as "cannot". */
export async function projectsNotBrowsable(jira: JiraClient, projectKeys: readonly string[]): Promise<string[]> {
  const denied: string[] = [];
  for (const key of projectKeys) {
    const r = await jira.request<PermissionsReply>('GET', `/rest/api/3/mypermissions?projectKey=${enc(key)}&permissions=BROWSE_PROJECTS`);
    if (!r.ok || r.data.permissions?.BROWSE_PROJECTS?.havePermission !== true) denied.push(key);
  }
  return denied;
}

export async function isJiraAdmin(jira: JiraClient): Promise<boolean> {
  const r = await jira.request<PermissionsReply>('GET', '/rest/api/3/mypermissions?permissions=ADMINISTER');
  return r.ok && r.data.permissions?.ADMINISTER?.havePermission === true;
}

/** Projects the viewer can browse, by name; at most 200. No issue counts: counting would read issues of every project. */
export async function listBrowsableProjects(jira: JiraClient): Promise<ProjectInfo[]> {
  const out: ProjectInfo[] = [];
  let startAt = 0;
  for (let guard = 0; guard < 4; guard++) {
    const r = await jira.request<{ values?: { key?: string; name?: string }[]; isLast?: boolean }>('GET', `/rest/api/3/project/search?startAt=${startAt}&maxResults=50&orderBy=name`);
    if (!r.ok) break;
    const values = r.data.values ?? [];
    for (const p of values) if (p.key) out.push({ key: p.key, name: p.name ?? p.key });
    startAt += values.length;
    if (r.data.isLast !== false || !values.length) break;
  }
  return out;
}

export type SpacesResult = { connected: true; spaces: SpaceInfo[] } | { connected: false; reason: string };

/** Confluence spaces the viewer can see. `connected: false` when Confluence is not installed or not reachable for this user. */
export async function listConfluenceSpaces(confluence: JiraClient): Promise<SpacesResult> {
  const r = await confluence.request<{ results?: { id?: string; key?: string; name?: string; type?: string }[] }>('GET', '/wiki/api/v2/spaces?limit=100&status=current&sort=name');
  if (!r.ok) {
    return { connected: false, reason: r.status === 401 || r.status === 403 ? 'Undertow is not allowed to read Confluence for you yet.' : 'Confluence is not connected to Undertow on this site.' };
  }
  const spaces: SpaceInfo[] = [];
  for (const s of r.data.results ?? []) {
    if (!s.id || !s.key) continue;
    // personal spaces are the viewer's own in this list; create rights beyond that are checked when the page is written
    spaces.push({ id: s.id, key: s.key, name: s.name ?? s.key, canCreate: true });
  }
  return { connected: true, spaces };
}
