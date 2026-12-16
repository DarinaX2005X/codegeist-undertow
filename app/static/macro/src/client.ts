// The one way the macro talks to the backend: the Forge bridge inside Confluence, the local harness in Vite dev outside it.
import type { ApiResponse } from '@contract';
import type { ReworkCase } from '@engine-types';
import { call } from '../../shared/api';

/** Custom UI always runs in the host's iframe; a top-level page is the local dev server. */
export const inHost = typeof window !== 'undefined' && window.self !== window.top;
export const useHarness = import.meta.env.DEV && !inHost;

export async function getCase(caseId: string): Promise<ApiResponse<ReworkCase>> {
  if (import.meta.env.DEV && !inHost) return (await import('./dev')).answer(caseId);
  return call('getCase', { caseId });
}
