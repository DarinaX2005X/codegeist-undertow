import { AREAS, PRODUCT_FEATURE_MEDIAN_HOURS, SAMPLE_CASE, SAMPLE_CHECK, SAMPLE_PERIOD } from './sample';
import type { AreaInput, Basis, LossIssue, LossKind } from './sample';

/* Shapes the kit components take. The engine in app/ produces the same shapes. */

export interface Area {
  id: string;
  name: string;
  projectKey: string;
  lostHours: number;
  loggedHours: number;
  estimatedHours: number;
  /** 0..1 share of lostHours that comes from worklogs */
  loggedShare: number;
  /** last period's depth (the tide mark); null when the previous period is not known */
  previousLostHours: number | null;
  featureMedianHours: number;
  /** area feature median / product feature median; NaN when there is no multiplier to state */
  featureTax: number;
  /** what the section writes under the name instead of "features 2.0×", e.g. "3 features, too few" */
  featureTaxLabel?: string;
  byKind: Record<LossKind, number>;
  issues: LossIssue[];
  features: AreaInput['features'];
}

export const round1 = (n: number) => Math.round(n * 10) / 10;

export function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function deriveArea(a: AreaInput, productMedian = PRODUCT_FEATURE_MEDIAN_HOURS): Area {
  const sum = (b?: Basis) => a.issues.filter((i) => !b || i.basis === b).reduce((t, i) => t + i.hours, 0);
  const lost = sum();
  const logged = sum('logged');
  const byKind: Record<LossKind, number> = { bug: 0, incident: 0, reopened: 0, feature: 0 };
  a.issues.forEach((i) => (byKind[i.kind] += i.hours));
  const fm = median(a.features.map((f) => f.hours));
  return {
    id: a.id,
    name: a.name,
    projectKey: a.projectKey,
    lostHours: round1(lost),
    loggedHours: round1(logged),
    estimatedHours: round1(lost - logged),
    loggedShare: lost ? logged / lost : 0,
    previousLostHours: a.previousLostHours,
    featureMedianHours: fm,
    featureTax: productMedian ? fm / productMedian : 1,
    byKind,
    issues: [...a.issues].sort((x, y) => y.hours - x.hours),
    features: [...a.features].sort((x, y) => y.hours - x.hours),
  };
}

export const SAMPLE_AREAS: Area[] = AREAS.map((a) => deriveArea(a)).sort((x, y) => y.lostHours - x.lostHours);
export const SAMPLE_PRODUCT_LOST = round1(SAMPLE_AREAS.reduce((t, a) => t + a.lostHours, 0));
export { SAMPLE_PERIOD, SAMPLE_CASE, SAMPLE_CHECK, PRODUCT_FEATURE_MEDIAN_HOURS };

/* Payback: rework hours divided by the weekly hours its stories are expected to remove. */
export function deriveCase(area: Area, weeks: number) {
  const storyHours = SAMPLE_CASE.stories.reduce((t, s) => t + s.hours, 0);
  const targeted = new Set(SAMPLE_CASE.stories.flatMap((s) => s.targets));
  const targetedHours = area.issues.filter((i) => targeted.has(i.key)).reduce((t, i) => t + i.hours, 0);
  const weeklyLost = area.lostHours / weeks;
  const weeklyTargeted = targetedHours / weeks;
  return {
    storyHours,
    targetedHours: round1(targetedHours),
    weeklyLost: round1(weeklyLost),
    weeklyTargeted: round1(weeklyTargeted),
    paybackWeeks: Math.ceil(storyHours / weeklyTargeted),
  };
}

export function deriveCheck() {
  const avg = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
  const before = round1(avg(SAMPLE_CHECK.beforeWeeks));
  const after = round1(avg(SAMPLE_CHECK.afterWeeks));
  const savedPerWeek = round1(before - after);
  const savedSoFar = round1(SAMPLE_CHECK.afterWeeks.reduce((t, x) => t + (before - x), 0));
  return {
    before,
    after,
    savedPerWeek,
    savedSoFar,
    weeksAfter: SAMPLE_CHECK.afterWeeks.length,
    reworkHours: SAMPLE_CHECK.reworkHours,
    paybackWeek: Math.ceil(SAMPLE_CHECK.reworkHours / savedPerWeek),
  };
}

/* Formatting shared by every component: one way to write hours and multipliers. */
export const fmtHours = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
export const fmtTax = (t: number) => `${t.toFixed(1)}×`;
export const fmtShare = (s: number) => `${Math.round(s * 100)}%`;

export const KIND_LABEL: Record<LossKind, { one: string; many: string }> = {
  bug: { one: 'bug', many: 'Bugs' },
  incident: { one: 'incident', many: 'Incidents' },
  reopened: { one: 'reopened issue', many: 'Reopened issues' },
  feature: { one: 'slower feature', many: 'Slower features' },
};
