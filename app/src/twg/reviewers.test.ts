import { beforeEach, expect, test, vi } from 'vitest';
import { reviewers } from './reviewers';
const user = vi.hoisted(() => ({requestJira: vi.fn(), requestTeamworkGraph: vi.fn()}));
vi.mock('@forge/api', () => ({default: {asUser: () => user}, route: String.raw}));
const answer = (body: unknown) => ({ok:true, json:async () => body});
beforeEach(() => {
  vi.resetAllMocks();
  const issues = ['a', 'a', 'b', 'c', 'd', 'e'].map((accountId,i) => ({key:'FIX-'+(i+1), fields:{assignee:{accountId}}}));
  user.requestJira.mockResolvedValue(answer({issues}));
});

test('groups current assignees once, caps lookups and counts shared teams', async () => {
  const node = {id:'1',displayName:'Billing'};
  user.requestTeamworkGraph.mockResolvedValue(answer({data:{atlassianUserInTeams:{edges:[{node},{node}]}}}));
  const result = await reviewers({issueKeys:['FIX-1','FIX-2','FIX-3','FIX-4','FIX-5','FIX-6','fake") or assignee is not empty']});
  expect(user.requestTeamworkGraph).toHaveBeenCalledTimes(4);
  expect(user.requestJira.mock.calls[0]![1].body).not.toContain('fake');
  expect(result.teams).toEqual([{id:'1', name:'Billing (4 of 4)'}]);
});
test('no data if Jira does not return an assignee', async () => {
  expect((await reviewers({issueKeys:['FIX-9']})).available).toBe(false);
  expect(user.requestTeamworkGraph).not.toHaveBeenCalled();
});
test('a denied graph query leaves the plan available without suggestions', async () => {
  user.requestTeamworkGraph.mockRejectedValue(new Error('denied'));
  expect((await reviewers({issueKeys:['FIX-2']})).teams).toEqual([]);
});
