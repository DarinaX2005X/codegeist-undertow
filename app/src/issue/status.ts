// The collapsed lozenge of jira:issueContext `undertow-issue` ("Payments lost 212 h"), from dynamicProperties.
// Quiet areas return nothing: no lozenge on every issue. Wiring (src/issueStatus.ts):
//   export const issueStatus = makeIssueStatus((key, accountId) => routes.getIssueContext({ issueKey: key }, { accountId } as never));
import type { IssueContextView } from '../api/contract';
import { lozengeLabel } from './words';

export type StatusProperty = { status: { type: 'lozenge'; value: { label: string; type: 'moved' } } } | Record<string, never>;

export function statusFor(view: Pick<IssueContextView, 'warn' | 'area'> | null | undefined): StatusProperty {
  if (!view?.warn || !view.area) return {};
  return { status: { type: 'lozenge', value: { label: lozengeLabel(view.area.area.name, view.area.leak.hours), type: 'moved' } } };
}

interface Payload {
  context?: { accountId?: string; extension?: { issue?: { key?: string } } };
  extension?: { issue?: { key?: string } };
  accountId?: string;
}

/** Never throws: a failing lookup must not break the issue view, it just shows no lozenge. */
export function makeIssueStatus(load: (issueKey: string, accountId: string) => Promise<IssueContextView>) {
  return async (payload?: Payload): Promise<StatusProperty> => {
    const key = payload?.extension?.issue?.key ?? payload?.context?.extension?.issue?.key;
    const accountId = payload?.context?.accountId ?? payload?.accountId;
    if (!key || !accountId) return {};
    try {
      return statusFor(await load(key, accountId));
    } catch {
      return {};
    }
  };
}
