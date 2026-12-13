// The one way every screen of static/main talks to the backend.
// Inside Jira: the Forge bridge to the resolver `ui` (static/shared/api.ts).
// Vite dev outside Jira: the local harness in ./dev.ts answers the same calls by running the engine on the bundled sample,
// so every screen opens on localhost with real numbers. The harness is dropped from the production build.
import type { ApiResponse, UiApiName, UiData, UiPayload } from '@contract';
import { call } from '../../../shared/api';

/** Custom UI always runs in Jira's iframe; a top-level page is the local dev server. */
export const inJira = typeof window !== 'undefined' && window.self !== window.top;
export const useHarness = import.meta.env.DEV && !inJira;

type Harness = typeof import('./dev');
let harness: Promise<Harness> | null = null;

export async function api<N extends UiApiName>(
  name: N,
  ...payload: UiPayload<N> extends void ? [] : [UiPayload<N>]
): Promise<ApiResponse<UiData<N>>> {
  if (import.meta.env.DEV && !inJira) {
    harness ??= import('./dev');
    const h = await harness;
    return h.answer(name, payload[0] as UiPayload<N>);
  }
  return call(name, ...payload);
}

/** Unwraps an answer or throws it as an ApiFailure, for code that wants try/catch. */
export class ApiFailure extends Error {
  constructor(public readonly error: Extract<ApiResponse<unknown>, { ok: false }>['error']) {
    super(error.message);
  }
}
