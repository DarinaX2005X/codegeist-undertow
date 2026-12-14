// What the panel reads. The resolver's IssueContextView plus optional extras the resolver may add (a site that has not
// got them yet still renders: every extra has a plain fallback in the words).
import type { IssueContextView } from '@contract';
import type { Kind } from '@engine-types';

export type PanelView = IssueContextView & {
  /** how many real areas the map has, for "the costliest of 9 areas" */
  areaCount?: number;
  /** median leak share and hours of the other areas: what "typical" means for this comparison */
  typicalLeakShare?: number;
  typicalLeakHours?: number;
  period?: { key: string; label: string };
  issueKind?: Kind;
};
