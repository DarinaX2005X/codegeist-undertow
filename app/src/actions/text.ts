// The sentences of the answers. Plain code: every figure comes from the engine, every phrase is fixed here.
// Order of facts (DESIGN, Rovo and MCP answers): figure with unit and period, basis, what it is made of, comparison,
// heaviest issues, feature tax. Wording says "correlates with" and "likely", never "caused".
import type { Bundle } from './types';
import type { AreaResult, FeatureTax, HoursSource, Measure, PeriodInfo, Range, Receipt } from '../engine/types';
import { fmtHours, fmtPct, round1 } from '../engine/util';

export { fmtHours, fmtPct };

/** "84% from worklogs, the rest estimated from time in progress". */
export function basis(source: HoursSource, loggedShare: number): string {
  if (source === 'logged') return 'all from worklogs';
  if (source === 'estimate') return 'estimated from time in progress, no worklogs';
  const pct = Math.min(99, Math.max(1, Math.round(loggedShare * 100)));
  return `${pct}% from worklogs, the rest estimated from time in progress`;
}

export function measureBasis(m: Pick<Measure, 'hoursSource' | 'loggedShare'>): string {
  return basis(m.hoursSource, m.loggedShare);
}

export function periodPhrase(p: Pick<PeriodInfo, 'key' | 'label'>): string {
  return p.key.startsWith('last-') ? `the ${p.label.toLowerCase()}` : p.label;
}

export function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** "In the Quayside sample product" / "In your Jira (projects PAY and OPS)". */
export function datasetLead(b: Bundle): string {
  if (b.dataset === 'sample') return `In the ${b.sampleName ?? 'bundled'} sample product`;
  const keys = b.projectKeys.slice(0, 4);
  const more = b.projectKeys.length > keys.length ? ` and ${b.projectKeys.length - keys.length} more` : '';
  return keys.length ? `In your Jira (${keys.length === 1 ? 'project' : 'projects'} ${joinList(keys)}${more})` : 'In your Jira';
}

/** Said once at the end of an answer about the sample, so nobody mistakes it for their own data. */
export function sampleNote(b: Bundle): string {
  if (b.dataset !== 'sample') return '';
  return b.sampleAsOf ? ` Quayside sample as of ${b.sampleAsOf.slice(0,10)}.` : ' This is the sample product, not your projects: your own Jira has not been analysed in Undertow yet.';
}

export function syncNote(b: Bundle): string {
  return b.dataset === 'site' && b.lastSyncAt ? ` Figures are as of the last sync, ${b.lastSyncAt.slice(0, 10)}.` : '';
}

export const times = (x: number): string => `${round1(x).toFixed(1)}×`;

export function weeks(w: number): string {
  if (w < 1) return 'less than a week';
  const r = Math.round(w);
  return `${r} week${r === 1 ? '' : 's'}`;
}

export function weeksRange(r: Range): string {
  const lo = Math.round(r.low);
  const hi = Math.round(r.high);
  return lo === hi ? weeks(r.mid) : `${weeks(r.mid)} (likely ${lo} to ${hi})`;
}

/** The parts of a leak, zero parts left out: "106 h in bugs, 41.5 h in incidents and 136.1 h of slower features". */
export function partsOf(ar: AreaResult): string {
  const parts: string[] = [];
  if (ar.unplanned.bugs.hours > 0) parts.push(`${fmtHours(ar.unplanned.bugs.hours)} in bugs`);
  if (ar.unplanned.incidents.hours > 0) parts.push(`${fmtHours(ar.unplanned.incidents.hours)} in incidents`);
  if (ar.unplanned.reopened.hours > 0) parts.push(`${fmtHours(ar.unplanned.reopened.hours)} in reopened work`);
  if (ar.featureTax.excess.hours > 0) parts.push(`${fmtHours(ar.featureTax.excess.hours)} of slower features (feature tax)`);
  return joinList(parts);
}

/** The feature tax in words, always with its range and the number of features, or the reason there is none. */
export function featureSentence(area: string, ft: FeatureTax, what: 'short' | 'long' = 'short'): string {
  if (ft.status === 'too_few') return `There are too few finished features in ${area} to compare (${ft.n}, at least 5 are needed), so no feature tax is counted.`;
  const range = ft.low !== undefined && ft.high !== undefined ? `likely ${times(ft.low)} to ${times(ft.high)}, ${ft.n} features` : `${ft.n} features`;
  const subject = ft.perPoint ? `A story point in ${area}` : `Features in ${area}`;
  const m = ft.multiplier !== undefined ? times(ft.multiplier) : undefined;
  if (ft.status === 'unclear') {
    return `${subject} took ${m ? `${m} as long` : 'about as long'} as in the rest of the product (${range}), but that range includes no difference, so no feature tax is counted.`;
  }
  const tail = what === 'long' ? '; that correlates with the condition of the area, and Undertow does not claim it is the reason' : '';
  return `${subject} ${ft.perPoint ? 'takes' : 'take'} ${m ? `${m} as long` : 'longer'} as in the rest of the product (${range})${tail}.`;
}

export function heaviest(receipts: readonly Receipt[], n = 3): string {
  const top = receipts.filter((r) => r.contribution > 0).slice(0, n);
  if (!top.length) return '';
  return `Heaviest: ${top.map((r) => `${r.issueKey} (${fmtHours(r.contribution)})`).join(', ')}.`;
}

export function shortSummary(s: string, max = 60): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}...` : t;
}

export function moneyPhrase(hoursValue: number, rate: number, currency: string): string {
  const n = Math.round(hoursValue * rate);
  return `about ${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} ${currency}`;
}
