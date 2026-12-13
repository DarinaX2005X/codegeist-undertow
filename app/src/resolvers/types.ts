import type { ApiResponse, UiApiName, UiData, UiPayload } from '../api/contract';

/** What Forge passes to a resolver; accountId and cloudId are trusted, payload is not. */
export interface UiContext {
  accountId?: string;
  cloudId?: string;
  installContext?: string;
  extension?: Record<string, unknown>;
}

export type UiHandler<N extends UiApiName> = (payload: UiPayload<N>, context: UiContext) => Promise<ApiResponse<UiData<N>>>;
export type UiRoutes = { [N in UiApiName]: UiHandler<N> };
