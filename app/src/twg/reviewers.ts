import api, { route } from '@forge/api';
import type { DevActivity } from '../api/contract';

const TEAM_QUERY = `query UndertowTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 25) {
    edges { node { ... on AtlassianTeam { id displayName } } }
  }
}`;

type Search = { issues?: { key: string; fields?: { assignee?: { accountId?: string } } }[] };
type TeamResponse = { data?: { atlassianUserInTeams?: { edges?: { node?: { id?: string; displayName?: string } }[] } } };

/** Re-read the issue list as this viewer. Never infer ownership from a team membership. */
export async function reviewers({issueKeys}: {issueKeys: string[]}): Promise<DevActivity> {
  const none = (reason: string): DevActivity => ({ available: false, reason, pullRequests: [], deployments: [], teams: [] });
  const keys = [...new Set(issueKeys.filter(k => /^[a-zA-Z][a-zA-Z0-9_]*-\d+$/.test(k)))].slice(0, 10);
  if (!keys.length) return none('No contributing issues to match to a team.');
  try {
    const viewer = api.asUser();
    const res = await viewer.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql: 'key in (' + keys.join(',') + ')', fields: ['assignee'], maxResults: 10 }),
    });
    if (!res.ok) return none('Jira could not return current assignees for these issues.');
    const { issues = [] } = await res.json() as Search;
    const byKey = new Map(issues.map(i => [i.key, i.fields?.assignee?.accountId]));
    const people = [...new Set(keys.map(k => byKey.get(k)).filter((x): x is string => !!x))].slice(0, 4);
    if (!people.length) return none('These issues have no visible assignees.');
    const teams = new Map<string, {id: string; name: string; count: number}>();
    const results = await Promise.allSettled(people.map(async accountId => {
      const r = await viewer.requestTeamworkGraph(TEAM_QUERY, {userId: 'ari:cloud:identity::user/' + accountId}, 'UndertowTeams');
      if (!r.ok) return;
      const body = await r.json() as TeamResponse;
      const seen = new Set<string>();
      for (const {node} of body.data?.atlassianUserInTeams?.edges ?? []) {
        if (!node?.id || !node.displayName || seen.has(node.id)) continue;
        seen.add(node.id);
        teams.set(node.id, {id: node.id, name: node.displayName, count: (teams.get(node.id)?.count ?? 0) + 1});
      }
    }));
    if (results.every(r => r.status === 'rejected') || !teams.size) return none('No team memberships visible in Teamwork Graph. Check permissions or ask the assignees directly.');
    const ranked = [...teams.values()].sort((x,y) => y.count-x.count || x.name.localeCompare(y.name)).slice(0,5);
    return {
      available:true, pullRequests:[], deployments:[],
      teams: ranked.map(({id, name, count}) => ({id, name: name + ' (' + count + ' of ' + people.length + ')'})),
      reason: 'Teamwork Graph memberships for up to four assignees on the top ten issues. A team can help review this proposal without owning the component.',
    };
  } catch {
    return none('Jira or Teamwork Graph did not respond. You can still review the plan.');
  }
}
