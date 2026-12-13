// Typed bridge to the resolver `ui`. Every frontend calls the backend only through `call`.
import { invoke } from '@forge/bridge';
import type { ApiResponse, UiApiName, UiData, UiPayload } from '@contract';

export async function call<N extends UiApiName>(name: N, ...payload: UiPayload<N> extends void ? [] : [UiPayload<N>]): Promise<ApiResponse<UiData<N>>> {
  try {
    return (await invoke(name, (payload[0] ?? {}) as Record<string, unknown>)) as ApiResponse<UiData<N>>;
  } catch (e) {
    return { ok: false, error: { code: 'INTERNAL', message: e instanceof Error ? e.message : String(e), retryable: true } };
  }
}
