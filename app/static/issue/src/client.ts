// The one way the panel talks to the backend: the Forge bridge inside Jira, the local harness in Vite dev outside it.
import type { ApiResponse } from '@contract';
import { call } from '../../shared/api';
import type { PanelView } from './view';

/** Custom UI always runs in Jira's iframe; a top-level page is the local dev server. */
export const inJira = typeof window !== 'undefined' && window.self !== window.top;
export const useHarness = import.meta.env.DEV && !inJira;

export async function getIssueContext(issueKey: string): Promise<ApiResponse<PanelView>> {
  if (import.meta.env.DEV && !inJira) {
    const h = await import('./dev');
    return h.answer(issueKey);
  }
  return (await call('getIssueContext', { issueKey })) as ApiResponse<PanelView>;
}
