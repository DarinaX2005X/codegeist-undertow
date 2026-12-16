// What a case is in words: its build steps in the order the case consumer runs them, its verdict told in engineering
// hours, and the periods it refers to. One place, so the builder, the case page and the list say the same thing.
import type { CasePlan, PeriodKey, ReworkCase, Verdict } from '@engine-types';
import { MIN_DROP, P_THRESHOLD } from '../../../../src/engine/verdict';
import { periodBounds } from '../../../../src/engine/period';
import { mondayOnOrAfter } from '../../../../src/engine/util';
import { fmtH, fmtWhole, periodPhrase } from '../api/adapter';

export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const weeksWord = (w: number) => {
  const r = Math.max(1, Math.round(w));
  return `${r} ${r === 1 ? 'week' : 'weeks'}`;
};

export function periodLabel(key: PeriodKey, now: string): string {
  try {
    return periodBounds(key, now).label;
  } catch {
    return 'the chosen period';
  }
}
export function periodWords(key: PeriodKey, now: string): string {
  return periodPhrase({ key, label: periodLabel(key, now) });
}

/* ---------- building: the steps the case consumer records, in its order ---------- */

export type StepId = 'epic' | 'stories' | 'links' | 'page' | 'epicLink';
export type StepState = 'done' | 'now' | 'wait' | 'failed' | 'skipped';
export interface Step {
  id: StepId;
  label: string;
  state: StepState;
  note?: string;
}

const REACHED: Record<ReworkCase['state'], number> = {
  draft: 0,
  epic_created: 1,
  stories_created: 2,
  links_created: 3,
  page_created: 4,
  epic_updated: 5,
  done: 6,
  failed: -1,
};

export type BuildPhase = 'building' | 'built' | 'half' | 'failed';

/** Where the build of a case stands. A page failure leaves state 'done' with pageError; an epic failure ends in 'failed'. */
export function buildPhase(c: ReworkCase, jobFailed = false): BuildPhase {
  if (c.state === 'failed' || (jobFailed && c.state !== 'done')) return 'failed';
  if (c.state === 'done') return c.pageError ? 'half' : 'built';
  return 'building';
}

/** How many steps the case has passed, from what it recorded (a failed case counts what it created). */
function reachedOf(c: ReworkCase): number {
  if (c.state !== 'failed') return REACHED[c.state];
  if (c.resumeFrom) return REACHED[c.resumeFrom];
  if (c.pageUrl) return 4;
  if (c.storyKeys.length) return 3;
  if (c.epicKey) return 1;
  return 0;
}

export function caseSteps(c: ReworkCase, where: { project: string; space?: string }, jobError?: string): Step[] {
  const n = c.plan.stories.length;
  const reached = reachedOf(c);
  const failed = c.state === 'failed';
  const pageFailed = !!c.pageError && !c.pageUrl;
  const base: Omit<Step, 'state'>[] = [
    { id: 'epic', label: `Creating the epic in ${where.project}` },
    { id: 'stories', label: `Adding ${plural(n, 'rework story', 'rework stories')}` },
    { id: 'links', label: 'Linking each story to the issues it targets' },
    { id: 'page', label: where.space ? `Writing the Confluence page in ${where.space}` : 'Writing the Confluence page' },
    { id: 'epicLink', label: 'Linking the page from the epic' },
  ];
  return base.slice(0, c.epicOnly ? 3 : base.length).map((b, i) => {
    let state: StepState = i < reached ? 'done' : i === reached ? 'now' : 'wait';
    let note: string | undefined;
    if (b.id === 'page' && pageFailed) {
      state = 'failed';
      note = c.pageError;
    } else if (b.id === 'epicLink' && pageFailed) state = 'skipped';
    else if (failed && i === reached) {
      state = 'failed';
      note = jobError;
    } else if (failed && i > reached) state = 'skipped';
    else if (c.state === 'done') state = 'done';
    return { ...b, state, ...(note ? { note } : {}) };
  });
}

/* ---------- the verdict, told in hours ---------- */

export const VERDICT_WORD: Record<Verdict['state'], string> = {
  waiting: 'Waiting for the rework',
  measuring: 'Measuring',
  paid_off: 'Cost recovered',
  not_clear: 'Too early to tell',
  no_improvement: 'No improvement yet',
};

function belowCost(c: ReworkCase) {
  const v = c.verdict;
  return v.state === 'not_clear' && !v.activityChanged && (v.changePct ?? 0) <= -MIN_DROP
    && (v.pValue ?? 1) < P_THRESHOLD && (v.actualCostHours ?? 0) > (v.realisedSavingsHours ?? 0)
    && (v.realisedSavingsHours ?? 0) > 0;
}

/** The display statement of a case's check, always in engineering hours: what came back against what it cost. */
export function verdictHeadline(c: ReworkCase, now: string): string {
  const a = c.areaName;
  const v = c.verdict;
  const b = hoursBalance(c, now);
  if (v.state === 'waiting' || !b) return `The ${a} rework has not started counting yet`;
  const back = fmtH(b.back);
  const cost = fmtH(b.cost);
  if (v.afterShare === undefined) return v.state === 'measuring' ? `Waiting for a full week of work in ${a}` : `Too little activity in ${a} to judge the fix`;
  if ((v.realisedSavingsHours ?? 0) < 0) return `${a} spent ${fmtH(Math.abs(v.realisedSavingsHours!))} h more than expected on fixes and slower features`;
  if (v.state === 'measuring') return `After ${plural(v.weeksAfter, 'week')} in ${a}, an estimated ${back} h back`;
  if (belowCost(c)) return `${a}’s share of lost time fell ${pct(-v.changePct!)}. Savings cover ${pct(b.share)} of the cost`;
  if (b.back >= b.cost && v.state === 'paid_off') return `Estimated savings in ${a} cover the ${cost} h ${b.costIsPlanned ? 'estimate' : 'cost'}`;
  return `${a} shows an estimated ${back} h back against ${cost} h ${b.costIsPlanned ? 'planned' : 'spent'}`;
}

export function verdictLead(c: ReworkCase, now: string, withShares = true): string {
  const v = c.verdict;
  const b = hoursBalance(c, now);
  if (v.state === 'waiting') return `The ${v.windowWeeks}-week check starts when ${c.epicKey ?? 'the rework'} is marked done.`;
  if (v.afterShare === undefined) return 'No hours were recorded for a full week in the comparison window yet.';
  const shares = withShares ? `Fixes and slower features took ${pct(v.beforeShare)} of hours before the rework and ${pct(v.afterShare)} after.` : '';
  if (v.state === 'measuring') return `${shares} The check covers ${v.windowWeeks} weeks.`;
  if (v.activityChanged) return `${shares} Workload changed enough to make this comparison uncertain.`;
  if (b && belowCost(c)) return `${shares} The fix still needs to recover ${fmtH(b.cost - b.back)} h to break even.`;
  if (v.state === 'not_clear') return `${shares} The evidence is inconclusive.`;
  if (v.state === 'no_improvement') return `${shares} There was no clear improvement during the check.`;
  const rest = b?.weeksLeft && b.perWeek ? ` At ${fmtH(b.perWeek)} h back per week, break-even could take another ${weeksWord(b.weeksLeft)}.` : '';
  return `${shares}${rest}` || 'Estimated savings covered the cost.';
}

/** Weeks of savings the realised figure covers: full weeks from the Monday after the rework to now (max 52). */
export function weeksSince(doneAt: string | undefined, now: string): number {
  if (!doneAt) return 0;
  const monday = mondayOnOrAfter(Date.parse(doneAt));
  return Math.max(0, Math.min(52, Math.floor((Date.parse(now) - monday) / (7 * 86_400_000))));
}

export interface HoursBalance {
  cost: number;
  costIsPlanned: boolean;
  back: number;
  perWeek: number | null;
  /** weeks still needed at the recent rate; null when nothing comes back */
  weeksLeft: number | null;
  share: number;
}

/** Hours recovered against the hours the rework cost, with the rate they come back at. */
export function hoursBalance(c: ReworkCase, now: string): HoursBalance | null {
  const v = c.verdict;
  if (v.realisedSavingsHours === undefined || v.actualCostHours === undefined) return null;
  const cost = v.actualCostHours;
  const back = Math.max(0, v.realisedSavingsHours);
  const weeks = weeksSince(c.reworkDoneAt, now);
  const perWeek = weeks > 0 ? v.realisedSavingsHours / weeks : null;
  const left = cost - back;
  return {
    cost,
    costIsPlanned: !(c.actualCostHours && c.actualCostHours > 0),
    back,
    perWeek,
    weeksLeft: left <= 0 ? 0 : perWeek && perWeek > 0.05 ? left / perWeek : null,
    share: cost > 0 ? back / cost : 0,
  };
}

/** One sentence in hours for a list row or a page lead. */
export function hoursSentence(c: ReworkCase, now: string): string {
  const v = c.verdict;
  const b = hoursBalance(c, now);
  if (v.state === 'waiting') return `Planned at ${fmtWhole(c.plan.costHours)} h. Counting starts when ${c.epicKey ? `${c.epicKey} is done` : 'the rework is marked done'}.`;
  if (!b) return v.sentence;
  const back = b.back > 0 ? `${fmtH(b.back)} of the ${fmtWhole(b.cost)} hours it cost are back` : `None of the ${fmtWhole(b.cost)} hours it cost is back yet`;
  if (b.weeksLeft === 0) return `${back}: it has paid for itself.`;
  if (b.weeksLeft !== null && b.perWeek) return `${back}, about ${fmtH(b.perWeek)} h a week. At that rate the rest takes ${weeksWord(b.weeksLeft)}.`;
  return `${back}.`;
}

/** The leak share change in words: "11% of hours lost before, 4% after". */
export function shareWords(v: Verdict): string | null {
  if (v.afterShare === undefined) return null;
  return `${pct(v.beforeShare)} of hours lost before, ${pct(v.afterShare)} after`;
}

/* ---------- the plan ---------- */

export function paybackRange(p: CasePlan): string {
  const w = p.paybackWeeks;
  if (!w) return '';
  const lo = Math.max(1, Math.round(w.low));
  const hi = Math.max(1, Math.round(w.high));
  return lo === hi ? '' : `likely between ${lo} and ${hi} weeks`;
}

/** "label:currency" → "issues labelled currency" etc.: why the issues of a story belong together. */
export function clusterWhy(key: string): string {
  if (key === 'remainder') return 'that share no single theme';
  const i = key.indexOf(':');
  const kind = i > 0 ? key.slice(0, i) : '';
  const value = i > 0 ? key.slice(i + 1) : key;
  if (kind === 'label') return `labelled “${value}”`;
  if (kind === 'component') return `in the component ${value}`;
  return `that mention “${value}”`;
}

export function money(hours: number, rate: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 0 }).format(hours * rate);
  } catch {
    return `${Math.round(hours * rate).toLocaleString('en-US')} ${currency}`;
  }
}
