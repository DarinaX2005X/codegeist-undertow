// Did the rework pay off? (PLAN engine 9, rules from the P8 simulation.) Weekly leak share before (the frozen baseline)
// against full weeks after the rework was done; one-sided permutation test with 2,000 seeded shuffles.
// paid_off needs p < 0.1 AND a fall of at least 20% AND steady activity AND savings covering rework cost. Wording: "likely", "correlates", never "caused".
import type { IssueFact, ReworkCase, Settings, Verdict, WeeklyPoint } from './types';
import { computeMap } from './map';
import { DAY, WEEK, fmtHours, fmtP, fmtPct, hash32, mean, mondayOnOrAfter, mulberry32, round, toDateOnly, toMs } from './util';

export const SHUFFLES = 2000;
export const P_THRESHOLD = 0.1;
export const MIN_DROP = 0.2;
export const ACTIVITY_CHANGE = 0.4;
/** "Saved so far" counts at most a year of weeks after the rework. */
export const MAX_SAVINGS_WEEKS = 52;
export const MIN_BASELINE_WEEKS = 4;

export type CaseRow = ReworkCase & { reworkDoneAt?: string; actualCostHours?: number };

export interface WeekHours {
  leak: number;
  all: number;
}

/** Leak share of a group of weeks, weighted by hours: a near-empty week cannot swing it. */
export function pooledShare(weeks: readonly WeekHours[]): number {
  let l = 0;
  let a = 0;
  for (const w of weeks) {
    l += w.leak;
    a += w.all;
  }
  return a > 0 ? l / a : 0;
}

/**
 * One-sided permutation test over whole weeks: how often a random split of the weeks shows a fall in leak share at
 * least as large as the real one. With equal hours every week this is the mean-of-shares test the P8 simulation ran.
 */
export function permutationP(before: readonly WeekHours[], after: readonly WeekHours[], seed: number): number {
  const obs = pooledShare(before) - pooledShare(after);
  const all = [...before, ...after];
  const nb = before.length;
  const rnd = mulberry32(seed);
  let hits = 0;
  for (let i = 0; i < SHUFFLES; i++) {
    for (let j = all.length - 1; j > 0; j--) {
      const k = Math.floor(rnd() * (j + 1));
      const tmp = all[j];
      const other = all[k];
      if (tmp === undefined || other === undefined) continue;
      all[j] = other;
      all[k] = tmp;
    }
    let lb = 0;
    let ab = 0;
    let la = 0;
    let aa = 0;
    all.forEach((w, j) => {
      if (j < nb) {
        lb += w.leak;
        ab += w.all;
      } else {
        la += w.leak;
        aa += w.all;
      }
    });
    if ((ab > 0 ? lb / ab : 0) - (aa > 0 ? la / aa : 0) >= obs - 1e-12) hits++;
  }
  return (hits + 1) / (SHUFFLES + 1);
}

/** P8: how often a real 30% fall is detected at this many weeks after. */
function powerPhrase(weeks: number): string {
  if (weeks >= 12) return 'about 9 times in 10';
  if (weeks >= 8) return 'about 4 times in 5';
  if (weeks >= 6) return 'about 3 times in 4';
  return 'about 6 times in 10';
}

export function verdict(caseRow: CaseRow, weekly: readonly WeeklyPoint[], now: string): Verdict {
  const nowMs = toMs(now);
  const area = caseRow.areaName;
  const W = Math.min(12, Math.max(4, Math.round(caseRow.plan.afterWindowWeeks || 6)));
  // A backdated completion must never let a week appear on both sides of the comparison.
  const cutoff = caseRow.reworkDoneAt ? toMs(caseRow.reworkDoneAt) : Infinity;
  const baseWeeks = caseRow.baseline.weeks.filter((w) => w.all > 0 && toMs(w.weekStart) + WEEK <= cutoff);
  const before = pooledShare(baseWeeks);
  const beforeShare = round(before, 3);
  const beforeAll = mean(baseWeeks.map((w) => w.all));
  const base = { windowWeeks: W, beforeShare };

  const doneAt = caseRow.reworkDoneAt ? toMs(caseRow.reworkDoneAt) : undefined;
  if (doneAt === undefined || doneAt > nowMs) {
    const what = caseRow.epicKey ? `epic ${caseRow.epicKey} is done or the rework is marked done` : 'the rework is marked done';
    return { ...base, state: 'waiting', weeksAfter: 0, activityChanged: false, sentence: `Waiting for the rework: the check in ${area} starts when ${what}.` };
  }

  // full weeks after the rework, Monday-based, oldest first; the verdict judges the first W of them (the after-window),
  // so later weeks never flip it; savings keep counting every full week up to now
  const first = mondayOnOrAfter(doneAt);
  const byWeek = new Map(weekly.map((w) => [w.weekStart.slice(0, 10), w]));
  const sinceDone: WeeklyPoint[] = [];
  for (let t = first; t + WEEK <= nowMs && sinceDone.length < MAX_SAVINGS_WEEKS; t += WEEK) {
    const key = new Date(t).toISOString().slice(0, 10);
    sinceDone.push(byWeek.get(key) ?? { weekStart: key, leak: 0, unplanned: 0, all: 0, featuresDone: 0 });
  }
  const windowWeeks = sinceDone.slice(0, W);
  const weeksAfter = windowWeeks.length;
  const usable = windowWeeks.filter((w) => w.all > 0);
  const afterShare = usable.length ? round(pooledShare(usable), 3) : undefined;
  const changePct = afterShare !== undefined && before > 0 ? round((pooledShare(usable) - before) / before, 3) : undefined;
  const afterAll = mean(usable.map((w) => w.all));
  const activityChanged = usable.length >= 2 && beforeAll > 0 && Math.abs(afterAll - beforeAll) / beforeAll > ACTIVITY_CHANGE;

  // realised so far: what the lower share saved on the hours actually worked, against the hours the rework took
  let saved = 0;
  for (const w of sinceDone) saved += before * w.all - w.leak;
  const realisedSavingsHours = round(saved, 1);
  // no hours logged on the epic yet means "not known", not "free": fall back to the planned cost and say so
  const hasActual = caseRow.actualCostHours !== undefined && caseRow.actualCostHours > 0;
  const actualCostHours = round(hasActual ? (caseRow.actualCostHours ?? 0) : caseRow.plan.costHours, 1);
  const costWord = hasActual ? 'its cost' : 'its planned cost';
  const paybackProgress = actualCostHours > 0 ? round(Math.max(0, saved) / actualCostHours, 2) : undefined;
  const money = { realisedSavingsHours, actualCostHours, ...(paybackProgress !== undefined ? { paybackProgress } : {}) };
  const savedPhrase =
    saved > 0
      ? `Saved so far: ${fmtHours(saved)}${paybackProgress !== undefined ? `, ${fmtPct(paybackProgress)} of ${costWord}` : ''}.`
      : 'Nothing saved so far.';
  const activityPhrase = activityChanged
    ? ` Hours worked in ${area} changed by ${fmtPct(Math.abs(afterAll - beforeAll) / beforeAll)} since the rework, so this comparison is less reliable.`
    : '';
  const shares = (a: number): string => `${fmtPct(a)} of hours leaked, against ${fmtPct(beforeShare)} before`;

  if (weeksAfter < W) {
    const sofar = afterShare !== undefined ? ` So far ${shares(afterShare)}.` : '';
    return {
      ...base,
      state: 'measuring',
      weeksAfter,
      ...(afterShare !== undefined ? { afterShare } : {}),
      ...(changePct !== undefined ? { changePct } : {}),
      activityChanged,
      ...money,
      sentence: `Measuring: week ${weeksAfter} of ${W} after the rework in ${area}.${sofar}${activityPhrase}`,
    };
  }

  if (baseWeeks.length < MIN_BASELINE_WEEKS || usable.length < 2 || afterShare === undefined || changePct === undefined) {
    return {
      ...base,
      state: 'not_clear',
      weeksAfter,
      ...(afterShare !== undefined ? { afterShare } : {}),
      ...(changePct !== undefined ? { changePct } : {}),
      activityChanged,
      ...money,
      sentence: `Not clear: ${area} has too few weeks with recorded work ${baseWeeks.length < MIN_BASELINE_WEEKS ? 'before' : 'after'} the rework to compare.`,
    };
  }

  const pValue = round(permutationP(baseWeeks, usable, hash32(`${caseRow.caseId}|${weeksAfter}`)), 4);
  const fell = changePct < 0;
  const pct = fmtPct(Math.abs(changePct));
  const common = { ...base, weeksAfter, afterShare, changePct, pValue, activityChanged, ...money };

  if (!fell) {
    return {
      ...common,
      state: 'no_improvement',
      sentence: `No improvement: after the rework, leak in ${area} did not fall (${shares(afterShare)}).${activityPhrase} ${savedPhrase}`,
    };
  }
  if (pValue < P_THRESHOLD && -changePct >= MIN_DROP && !activityChanged) {
    if (actualCostHours <= 0 || saved < actualCostHours - 1e-8) {
      const gap = actualCostHours <= 0
        ? 'There is no rework cost to compare against.'
        : `Another ${fmtHours(actualCostHours - saved)} would cover ${costWord} of ${fmtHours(actualCostHours)}.`;
      return {
        ...common,
        state: 'not_clear',
        sentence: `Leak in ${area} fell by ${pct} (${fmtP(pValue)}). Payback is still unconfirmed. ${savedPhrase} ${gap}`,
      };
    }
    return {
      ...common,
      state: 'paid_off',
      sentence: `After the rework, leak in ${area} fell by ${pct} (likely, ${fmtP(pValue)}): ${shares(afterShare)}. The fall correlates with the rework. ${savedPhrase}`,
    };
  }
  const why =
    pValue < P_THRESHOLD && -changePct >= MIN_DROP
      ? activityPhrase.trim()
      : pValue < P_THRESHOLD
        ? `A fall under ${fmtPct(MIN_DROP)} is too small to call a payoff.`
        : `With ${weeksAfter} weeks after the rework, a real 30% fall is detected ${powerPhrase(weeksAfter)}, so this one may still be noise.`;
  return {
    ...common,
    state: 'not_clear',
    sentence: `Not clear yet: after the rework, leak in ${area} fell by ${pct} (${fmtP(pValue)}). ${why} ${savedPhrase}`,
  };
}

/**
 * The verdict of a case straight from facts: the area's weekly series from the Monday after the rework to today,
 * computed by the same engine as the map. The one way the resolver, the weekly job and the selfcheck get a verdict.
 */
export function verdictFor(caseRow: CaseRow, facts: readonly IssueFact[], settings: Settings, now: string): Verdict {
  if (!caseRow.reworkDoneAt || toMs(caseRow.reworkDoneAt) > toMs(now)) return verdict(caseRow, [], now);
  const from = toDateOnly(mondayOnOrAfter(toMs(caseRow.reworkDoneAt)));
  const to = toDateOnly(Math.min(toMs(now), toMs(from) + MAX_SAVINGS_WEEKS * WEEK));
  if (to < from) return verdict(caseRow, [], now);
  const map = computeMap(facts, settings, `custom:${from}_${to}`, now, { dataset: caseRow.dataset });
  return verdict(caseRow, map.areas.find((a) => a.area.id === caseRow.areaId)?.weekly ?? [], now);
}

/** Weeks between two instants, for "week n of W" outside the verdict (e.g. the case list). */
export function weeksBetween(fromIso: string, toIso: string): number {
  return Math.floor((toMs(toIso) - toMs(fromIso)) / (7 * DAY));
}
