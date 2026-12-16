// dynamicProperties for jira:issueContext `undertow-issue`: the collapsed status lozenge ("Payments lost 212 h"),
// shown only when the issue's area warns (src/issue). Uses the same getIssueContext route as the panel.
import { routes } from './resolvers';
import type { UiContext } from './resolvers';
import { makeIssueStatus } from './issue/status';

export const issueStatus = makeIssueStatus(async (issueKey, accountId) => {
  const res = await routes.getIssueContext({ issueKey }, { accountId } as UiContext);
  if (!res.ok) throw new Error(res.error.code);
  return res.data;
});
