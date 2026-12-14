// Dev-only (stub, being written): answers for the case, settings and first-run calls on localhost.
import type { ApiResponse, MapView, Overview, UiApiName } from '@contract';
import type { DatasetId, IssueFact, PeriodKey, Settings } from '@engine-types';

export interface HarnessCtx {
  sampleFacts: IssueFact[];
  siteFacts: IssueFact[];
  settings: Settings;
  now: string;
  mapOf: (dataset: DatasetId, period: PeriodKey) => ApiResponse<MapView>;
}

export function patchOverview(o: Overview): Overview {
  return o;
}

export function answerCaseUi(_name: UiApiName, _payload: unknown, _ctx: HarnessCtx): ApiResponse<unknown> | undefined {
  return undefined;
}
