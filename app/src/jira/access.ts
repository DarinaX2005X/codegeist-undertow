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

/** Whether the viewer may browse the project and create issues in it (where the case epic and stories are written). */
export async function canCreateIssues(jira: JiraClient, projectKey: string): Promise<boolean> {
  const r = await jira.request<PermissionsReply>('GET', `/rest/api/3/mypermissions?projectKey=${enc(projectKey)}&permissions=BROWSE_PROJECTS,CREATE_ISSUES`);
  return r.ok && r.data.permissions?.BROWSE_PROJECTS?.havePermission === true && r.data.permissions?.CREATE_ISSUES?.havePermission === true;
}

/** Whether the viewer may create pages in a space, from Confluence's own operation list for them. Unreadable counts as no. */
export async function spaceCanCreate(confluence: JiraClient, spaceKey: string): Promise<boolean> {
  const r = await confluence.request<{ operations?: { operation?: string; targetType?: string }[] }>('GET', `/wiki/rest/api/space/${enc(spaceKey)}?expand=operations`);
  return r.ok && (r.data.operations ?? []).some((o) => o.operation === 'create' && o.targetType === 'page');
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
    spaces.push({ id: s.id, key: s.key, name: s.name ?? s.key, canCreate: spaces.length < 40 ? await spaceCanCreate(confluence, s.key) : false });
  }
  return { connected: true, spaces };
}
