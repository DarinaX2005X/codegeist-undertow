// Undertow engine: pure, deterministic, no Forge imports, no clock (`now` is passed in), no Math.random.
import type { EngineApi } from './types';
import { attributeAreas } from './attribution';
import { computeMap } from './map';
import { periodRange } from './period';
import { planCase } from './plan';
import { similarIssues } from './similar';
import { verdict } from './verdict';

export * from './types';
export { NO_AREA, attributeAreas, chooseAreaSource, resolveAreas, slug, withAreas } from './attribution';
export type { AreaSource, Attribution, SourceChoice } from './attribution';
export { CAPPED_MARK, MAX_STRETCH_WORKING_DAYS, estimateSlices, isCappedSlice } from './estimate';
export type { EstimateOptions, StatusInterval } from './estimate';
export { ENGINE_VERSION, MIN_FEATURES, computeMap } from './map';
export type { MapOptions } from './map';
export { isPeriodKey, periodBounds, periodRange, standardPeriodKeys } from './period';
export { FALLBACK_STORY_HOURS, NO_CASE_SENTENCE, REMAINDER_KEY, clusterStories, planCase } from './plan';
export type { PlanOverrides } from './plan';
export { receiptsBalance } from './receipts';
export { MIN_SIMILARITY, jaccard, similarIssues } from './similar';
export type { SimilarOptions } from './similar';
export { EngineError, tokenize } from './util';
export type { EngineErrorCode } from './util';
export { permutationP, pooledShare, verdict, verdictFor } from './verdict';
export type { CaseRow, WeekHours } from './verdict';

/** The whole engine as one object, checked against the contract in types.ts. */
export const engine: EngineApi = { attributeAreas, computeMap, planCase, verdict, similarIssues, periodRange };
