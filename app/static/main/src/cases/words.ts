// What a case is in words: its build steps in the order the case consumer runs them, its verdict told in engineering
// hours, and the periods it refers to. One place, so the builder, the case page and the list say the same thing.
import type { CasePlan, PeriodKey, ReworkCase, Verdict } from '@engine-types';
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
  if (c.state === 'failed' || (jobFailed && c.state !== 'done')) return c.epicKey && c.storyKeys.length ? 'half' : 'failed';
  if (c.state === 'done') return c.pageError ? 'half' : 'built';
  return 'building';
}

/** How many steps the case has passed, from what it recorded (a failed case counts what it created). */
function reachedOf(c: ReworkCase): number {
  if (c.state !== 'failed') return REACHED[c.state];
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
  return base.map((b, i) => {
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
  paid_off: 'Paying off',
  not_clear: 'Too early to tell',
  no_improvement: 'No improvement yet',
};

/** The display statement of a case's check: what a manager would say out loud. */
export function verdictHeadline(c: ReworkCase): string {
  const a = c.areaName;
  const v = c.verdict;
  switch (v.state) {
    case 'waiting':
      return `The ${a} rework has not started counting yet`;
    case 'measuring':
      return `Measuring the ${a} rework, week ${v.weeksAfter} of ${v.windowWeeks}`;
    case 'paid_off':
      return `The ${a} rework is paying off`;
    case 'not_clear':
      return `Too early to tell whether the ${a} rework paid off`;
    case 'no_improvement':
      return `The ${a} rework has not paid off yet`;
  }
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
