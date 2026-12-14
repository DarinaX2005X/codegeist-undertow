// The engine's AreaResult as the kit's Area (kit/src/data/derive.ts), plus the words every screen uses for it.
// One place for these translations, so the map, the area and the receipts say the same thing the same way.
import type { Area, LossIssue, LossKind } from '@kit';
import type { AreaResult, FeatureTax, Measure, PeriodInfo, Receipt } from '@engine-types';

export const NO_AREA_ID = 'no-area';
export const SAMPLE_NAME = 'Quayside';

/* The sample's areas in the order a shopper and a merchant meet them, so the section reads like the product.
   A site has no such order: its areas keep the alphabet, and "No area" always closes the section. */
const SAMPLE_JOURNEY = ['onboarding', 'auth', 'search', 'checkout', 'payments', 'notifications', 'mobile-sync', 'reporting', 'admin'];

export function inProductOrder<T extends { id: string; name: string }>(areas: T[], sample: boolean): T[] {
  const rank = (a: T) => (a.id === NO_AREA_ID ? 1e6 : sample ? (SAMPLE_JOURNEY.indexOf(a.id) + 1 || 1e5) : 0);
  return [...areas].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export const r1 = (n: number) => Math.round(n * 10) / 10;

/** Hours as people write them: 301, 14.5, 0.3. */
export const fmtH = (n: number) => {
  const v = r1(n);
  return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
};
/** Whole hours for headlines and labels: 301. */
export const fmtWhole = (n: number) => Math.round(n).toLocaleString('en-US');
export const fmtX = (n: number) => `${n.toFixed(1)}×`;

/** The unplanned part of a leak: bugs, incidents and reopened work. */
export const unplannedHours = (a: AreaResult) => a.unplanned.total.hours;
/** The feature-tax part of a leak: hours finished features took beyond the product median (only when clear). */
export const featureTaxHours = (a: AreaResult) => a.featureTax.excess.hours;

/** What the section writes under an area's name. Only a clear multiplier is stated as a fact. */
export function taxLabel(t: FeatureTax): string {
  if (t.status === 'clear' && t.multiplier !== undefined) return `features ${fmtX(t.multiplier)}`;
  if (t.status === 'unclear' && t.multiplier !== undefined) return `features ${fmtX(t.multiplier)}, unclear`;
  if (t.n === 0) return 'no finished features';
  return `${t.n} feature${t.n === 1 ? '' : 's'}, too few`;
}

/** The feature tax in one plain sentence, with its range and the number of features it stands on. */
export function taxSentence(t: FeatureTax, areaName: string): string {
  if (t.status === 'too_few')
    return t.n === 0
      ? `No feature was finished in ${areaName} in this period, so there is nothing to compare.`
      : `Only ${t.n} feature${t.n === 1 ? ' was' : 's were'} finished in ${areaName} in this period. Undertow compares features from 5 up.`;
  const m = fmtX(t.multiplier ?? 1);
  const range = t.low !== undefined && t.high !== undefined ? `${t.low.toFixed(1)} to ${t.high.toFixed(1)} times` : '';
  const per = t.perPoint ? ' per story point' : '';
  const med = t.medianHours !== undefined && t.medianHoursRest !== undefined
    ? ` A typical feature there took ${fmtH(t.medianHours)} h${per}, against ${fmtH(t.medianHoursRest)} h elsewhere.`
    : '';
  if (t.status === 'clear')
    return `Features in ${areaName} take ${m} as long as elsewhere in the product, likely ${range}, from ${t.n} finished features.${med}`;
  return `Features in ${areaName} took ${m} as long as elsewhere, but the range runs from ${range} over ${t.n} features, so it is not clear yet and adds no hours.${med}`;
}

export function basisWord(m: Measure): string {
  if (m.hours <= 0) return '';
  if (m.hoursSource === 'logged') return 'all from worklogs';
  if (m.hoursSource === 'estimate') return 'estimated from time in progress, no worklogs';
  return `${Math.round(m.loggedShare * 100)}% from worklogs, the rest estimated from time in progress`;
}

const issue = (r: Receipt, kind: LossKind): LossIssue => ({
  key: r.issueKey,
  summary: r.summary,
  kind,
  hours: r.contribution,
  basis: r.hoursSource === 'logged' ? 'logged' : 'estimated',
  status: r.reason,
});

/** The issues of a measure as kit rows, kind by the part they were counted in. */
export function issuesOf(a: AreaResult): LossIssue[] {
  // a receipt that adds nothing (a feature of an unclear feature tax) is not a stratum of the leak
  return [
    ...a.unplanned.bugs.receipts.map((r) => issue(r, 'bug')),
    ...a.unplanned.incidents.receipts.map((r) => issue(r, 'incident')),
    ...a.unplanned.reopened.receipts.map((r) => issue(r, 'reopened')),
    ...a.featureTax.excess.receipts.map((r) => issue(r, 'feature')),
  ]
    .filter((i) => i.hours > 0)
    .sort((x, y) => y.hours - x.hours);
}

/** `previousHours`: the area's leak in the previous period, 0 when it had none, null when that period is not known. */
export function toKitArea(a: AreaResult, previousHours: number | null): Area {
  const t = a.featureTax;
  return {
    id: a.area.id,
    name: a.area.name,
    projectKey: '',
    lostHours: a.leak.hours,
    loggedHours: r1(a.leak.hours * a.leak.loggedShare),
    estimatedHours: r1(a.leak.hours * (1 - a.leak.loggedShare)),
    loggedShare: a.leak.hours > 0 ? a.leak.loggedShare : 1,
    previousLostHours: previousHours,
    featureMedianHours: t.medianHours ?? 0,
    featureTax: t.status === 'clear' && t.multiplier !== undefined ? t.multiplier : NaN,
    featureTaxLabel: taxLabel(t),
    byKind: {
      bug: a.unplanned.bugs.hours,
      incident: a.unplanned.incidents.hours,
      reopened: a.unplanned.reopened.hours,
      feature: t.excess.hours,
    },
    issues: issuesOf(a),
    features: t.excess.receipts.map((r) => ({ key: r.issueKey, summary: r.summary, hours: r.hours, basis: r.hoursSource === 'logged' ? 'logged' : 'estimated' })),
  };
}

/* ---------- periods in words ---------- */

/** "in the last 90 days", "in Q3 2026", "between Mar 1 and Apr 30". */
export function periodPhrase(p: Pick<PeriodInfo, 'key' | 'label'>): string {
  if (p.key.startsWith('last-')) return `in the ${p.label.toLowerCase()}`;
  if (p.key.startsWith('q:')) return `in ${p.label}`;
  return `between ${p.label.replace(' – ', ' and ')}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Sep 15 – Dec 14, 2026" from [from, to) ISO bounds. */
export function rangeText(from: string, to: string): string {
  const a = new Date(from);
  const b = new Date(Date.parse(to) - 86_400_000);
  const d = (x: Date) => `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}`;
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  return `${d(a)}${sameYear ? '' : `, ${a.getUTCFullYear()}`} – ${d(b)}, ${b.getUTCFullYear()}`;
}

export function dateText(iso: string): string {
  const x = new Date(iso);
  return `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}`;
}

export function timeText(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
