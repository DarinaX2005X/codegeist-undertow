// Resolver `ui`: the routing table of the UI API (contract.ts > UiApi). Builders replace a stub with the real
// handler in its own file and keep the table typed; the scaffold test asserts every UI_API_NAMES entry is routed.
import Resolver from '@forge/resolver';
import type { ApiResponse, UiApiName, UiData, UiPayload } from '../api/contract';
import { UI_API_NAMES } from '../api/contract';
import { notConfigured } from '../api/respond';

/** What Forge passes to a resolver; accountId and cloudId are trusted, payload is not. */
export interface UiContext {
  accountId?: string;
  cloudId?: string;
  installContext?: string;
  extension?: Record<string, unknown>;
}

export type UiHandler<N extends UiApiName> = (payload: UiPayload<N>, context: UiContext) => Promise<ApiResponse<UiData<N>>>;
export type UiRoutes = { [N in UiApiName]: UiHandler<N> };

const stub =
  <N extends UiApiName>(name: N): UiHandler<N> =>
  async () =>
    notConfigured<UiData<N>>(name);

export const routes: UiRoutes = {
  getOverview: stub('getOverview'),
  getMap: stub('getMap'),
  getArea: stub('getArea'),
  getDevActivity: stub('getDevActivity'),
  startSync: stub('startSync'),
  getJob: stub('getJob'),
  saveSettings: stub('saveSettings'),
  listProjects: stub('listProjects'),
  listSpaces: stub('listSpaces'),
  previewCase: stub('previewCase'),
  buildCase: stub('buildCase'),
  getCase: stub('getCase'),
  listCases: stub('listCases'),
  markReworkDone: stub('markReworkDone'),
  seedSample: stub('seedSample'),
  getSeed: stub('getSeed'),
  removeSample: stub('removeSample'),
  getIssueContext: stub('getIssueContext'),
};

const resolver = new Resolver();
for (const name of UI_API_NAMES) {
  const handler = routes[name] as UiHandler<typeof name>;
  resolver.define(name, async ({ payload, context }) => {
    try {
      return await handler(payload as never, context as UiContext);
    } catch (e) {
      console.error(`ui.${name} failed`, e);
      return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong on Undertow’s side. Try again.', retryable: true } };
    }
  });
}

export const ui = resolver.getDefinitions();
