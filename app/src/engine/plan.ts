// The rework plan for a case (PLAN engine 8): stories from deterministic clusters of the area's unplanned issues,
// each sized like an ordinary finished feature elsewhere; target = the median leak share of the other areas;
// payback = cost / weekly savings, with a range from the 25th and 75th percentile weekly leak.
import type { AreaResult, CasePlan, CaseStory, IssueFact, MapResult, Receipt, Settings } from './types';
import { NO_AREA, resolveAreas, slug } from './attribution';
import type { Item } from './items';
import { featureEffort } from './map';
import { DAY, EngineError, WEEK, cmp, fmtHours, median, quantile, round, round1, toMs, tokenOrder, tokenize } from './util';

export const NO_CASE_SENTENCE = 'This area leaks no more than a typical area';
export const REMAINDER_KEY = 'remainder';
export const FALLBACK_STORY_HOURS = 40;

export type PlanOverrides = Partial<Pick<CasePlan, 'afterWindowWeeks' | 'targetShare'>> & { storyCosts?: Record<string, number> };

const KIND_LABELS = new Set(['incident', 'postmortem', 'tech-debt', 'techdebt', 'debt', 'refactor', 'refactoring', 'bug', 'defect']);

interface Cluster {
  key: string;
  receipts: Receipt[];
  tenths: number;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export function planCase(map: MapResult, facts: readonly IssueFact[], areaId: string, settings: Settings, overrides: PlanOverrides = {}): CasePlan {
  if (areaId === NO_AREA.id) throw new EngineError('INVALID_INPUT', 'Issues without an area cannot get a rework case: give them an area first');
  const ar = map.areas.find((a) => a.area.id === areaId);
  if (!ar) throw new EngineError('AREA_NOT_FOUND', `No area "${areaId}" in this map`);
  const r = resolveAreas(facts, settings);
  const fromMs = toMs(map.period.from);
  const toMsV = toMs(map.period.to);
  const weeks = (toMsV - fromMs) / WEEK;

  const window = clamp(Math.round(overrides.afterWindowWeeks ?? settings.afterWindowWeeks ?? 6), 4, 12);
  const others = map.areas.filter((a) => a.area.id !== areaId && a.area.id !== NO_AREA.id && a.allHours > 0);
  const target = clamp(overrides.targetShare ?? (others.length ? median(others.map((a) => a.leakShare)) : ar.leakShare), 0, 1);
  const current = ar.leakShare;
  const allPerWeek = ar.allHours / weeks;
  const mid = (current - target) * allPerWeek;
  const base = {
    dataset: map.dataset,
    areaId,
    periodKey: map.period.key,
    targetShare: round(target, 3),
    currentShare: current,
    afterWindowWeeks: window,
    ...(settings.hourlyRate && settings.hourlyRate > 0 ? { money: { rate: settings.hourlyRate, currency: settings.currency ?? 'USD' } } : {}),
  };
  if (!(round1(mid) > 0)) {
    return { ...base, stories: [], costHours: 0, savingsPerWeek: { mid: 0, low: 0, high: 0 }, paybackWeeks: null };
  }

  // ---- story cost: the median ordinary finished feature elsewhere ----
  const inArea = (it: Item): boolean => (r.byItem.get(it)?.areas ?? []).some((a) => a.areaId === areaId);
  const effortsOutside = (inPeriod: boolean): number[] =>
    r.items
      .filter((it) => it.kind === 'feature' && it.doneAt !== undefined && !inArea(it) && (!inPeriod || (it.doneAt >= fromMs && it.doneAt < toMsV)))
      .map((it) => featureEffort(it).h)
      .filter((h) => h > 0);
  let costEach: number;
  let costReason: string;
  const inP = effortsOutside(true);
  if (inP.length) {
    costEach = round1(median(inP));
    costReason = `Sized like a typical finished feature elsewhere in the product: median ${fmtHours(costEach)} over ${inP.length} feature${inP.length === 1 ? '' : 's'} (${map.period.label.toLowerCase()})`;
  } else {
    const ever = effortsOutside(false);
    if (ever.length) {
      costEach = round1(median(ever));
      costReason = `Sized like a typical finished feature elsewhere in the product: median ${fmtHours(costEach)} over ${ever.length} feature${ever.length === 1 ? '' : 's'} (all time; none finished in this period)`;
    } else {
      costEach = FALLBACK_STORY_HOURS;
      costReason = `No finished features elsewhere to size from: ${FALLBACK_STORY_HOURS} h (a working week) assumed, edit it`;
    }
  }

  // ---- clusters ----
  const stories = clusterStories(ar, map, r.byKey, r.choice.source, settings);
  const out: CaseStory[] = stories.map((s) => {
    const edited = overrides.storyCosts?.[s.clusterKey];
    const costHours = edited !== undefined && edited >= 0 ? round1(edited) : costEach;
    return { ...s, costHours, costReason: edited !== undefined && edited >= 0 ? 'Edited' : costReason };
  });
  const costHours = round1(out.reduce((t, s) => t + s.costHours, 0));

  // ---- savings and payback ----
  const full = ar.weekly.filter((w) => {
    const t = Date.parse(`${w.weekStart}T00:00:00.000Z`);
    return t >= fromMs && t + 7 * DAY <= toMsV;
  });
  // feature tax is an overrun per feature, not a weekly event: spread it evenly instead of the week each feature finished
  const weeksUsed = full.length >= 4 ? full : ar.weekly;
  const excessPerWeek = ar.featureTax.status === 'clear' ? ar.featureTax.excess.hours / weeks : 0;
  const series = weeksUsed.map((w) => w.unplanned + excessPerWeek);
  const targetPerWeek = target * allPerWeek;
  let low = quantile(series, 0.25) - targetPerWeek;
  let high = quantile(series, 0.75) - targetPerWeek;
  low = Math.min(mid, Math.max(low, 0.1 * mid)); // a quiet quarter of weeks is floored at a tenth of the typical saving
  high = Math.max(mid, high);
  const savingsPerWeek = { mid: round1(mid), low: round1(low), high: round1(high) };
  const pb = (s: number): number => round1(costHours / Math.max(s, 0.1));
  return { ...base, stories: out, costHours, savingsPerWeek, paybackWeeks: { mid: pb(mid), low: pb(high), high: pb(low) } };
}

/** Deterministic clusters of an area's unplanned issues, as stories without cost. Also used by explain_area. */
export function clusterStories(
  ar: AreaResult,
  map: MapResult,
  byKey: Map<string, Item>,
  source: 'component' | 'epic' | 'label',
  settings: Pick<Settings, 'labelPrefix' | 'areaLabels'>,
): Omit<CaseStory, 'costHours' | 'costReason'>[] {
  const areaName = ar.area.name;
  const receipts = ar.unplanned.total.receipts.filter((x) => x.contribution > 0);
  const totalTenths = receipts.reduce((t, x) => t + Math.round(x.contribution * 10), 0);
  if (!receipts.length) return [];
  const n = receipts.length;
  const prefix = settings.labelPrefix?.toLowerCase();
  const ticked = new Set((settings.areaLabels ?? []).map((l) => l.toLowerCase()));
  const areaTokens = new Set(tokenize(areaName));

  const structural = (key: string): string[] => {
    const f = byKey.get(key)?.fact;
    if (!f) return [];
    const keys: string[] = [];
    // when areas are components, every component is an area of its own, so only labels can split one
    if (source !== 'component') for (const c of f.components) keys.push(`component:${c.trim()}`);
    for (const l of f.labels) {
      const low = l.toLowerCase();
      if (KIND_LABELS.has(low) || (prefix && low.startsWith(prefix)) || ticked.has(low) || slug(l) === ar.area.id) continue;
      keys.push(`label:${l.trim()}`);
    }
    return [...new Set(keys)].sort(cmp);
  };
  const tokensOf = (key: string, summary: string): string[] => tokenize(byKey.get(key)?.summary ?? summary);

  // how often each candidate appears in the area and in the rest of the product's unplanned issues
  const inAreaKeys = new Set(receipts.map((x) => x.issueKey));
  const restKeys = new Set<string>();
  for (const a of map.areas) {
    if (a.area.id === ar.area.id) continue;
    for (const x of a.unplanned.total.receipts) if (!inAreaKeys.has(x.issueKey)) restKeys.add(x.issueKey);
  }
  const structCount = new Map<string, number>();
  const tokenCount = new Map<string, number>();
  for (const x of receipts) {
    for (const k of structural(x.issueKey)) structCount.set(k, (structCount.get(k) ?? 0) + 1);
    for (const t of tokensOf(x.issueKey, x.summary)) tokenCount.set(t, (tokenCount.get(t) ?? 0) + 1);
  }
  const restTokenCount = new Map<string, number>();
  for (const k of [...restKeys].sort(cmp)) for (const t of tokenize(byKey.get(k)?.summary ?? '')) restTokenCount.set(t, (restTokenCount.get(t) ?? 0) + 1);
  const notEverywhere = (c: number): boolean => n < 5 || c <= 0.8 * n;
  const goodStruct = (k: string): boolean => {
    const c = structCount.get(k) ?? 0;
    return c >= 2 && notEverywhere(c);
  };
  const goodToken = (t: string): boolean => {
    const c = tokenCount.get(t) ?? 0;
    if (c < 3 || !notEverywhere(c) || areaTokens.has(t)) return false;
    if (!restKeys.size) return true;
    return c / n >= (2 * (restTokenCount.get(t) ?? 0)) / restKeys.size;
  };

  const candidates = new Map<string, string[]>();
  for (const x of receipts) {
    const s = structural(x.issueKey).filter(goodStruct);
    candidates.set(x.issueKey, s.length ? s : tokensOf(x.issueKey, x.summary).filter(goodToken).map((t) => `token:${t}`));
  }
  const pre = new Map<string, number>();
  for (const x of receipts) for (const k of candidates.get(x.issueKey) ?? []) pre.set(k, (pre.get(k) ?? 0) + Math.round(x.contribution * 10));
  const clusters = new Map<string, Cluster>();
  const loose: Receipt[] = [];
  for (const x of receipts) {
    const keys = candidates.get(x.issueKey) ?? [];
    if (!keys.length) {
      loose.push(x);
      continue;
    }
    const best = [...keys].sort((a, b) => (pre.get(b) ?? 0) - (pre.get(a) ?? 0) || cmp(a, b))[0] ?? '';
    let c = clusters.get(best);
    if (!c) {
      c = { key: best, receipts: [], tenths: 0 };
      clusters.set(best, c);
    }
    c.receipts.push(x);
    c.tenths += Math.round(x.contribution * 10);
  }
  const ranked = [...clusters.values()].filter((c) => c.receipts.length >= 2).sort((a, b) => b.tenths - a.tenths || cmp(a.key, b.key));
  const taken: Cluster[] = [];
  for (const c of ranked) {
    if (taken.length >= 5) break;
    if (taken.length < 3 || c.tenths >= 0.1 * totalTenths) taken.push(c);
    else break;
  }
  const takenKeys = new Set(taken.flatMap((c) => c.receipts.map((x) => x.issueKey)));
  const rest = receipts.filter((x) => !takenKeys.has(x.issueKey));
  const restTenths = rest.reduce((t, x) => t + Math.round(x.contribution * 10), 0);

  const stories: Omit<CaseStory, 'costHours' | 'costReason'>[] = taken.map((c) => ({
    title: storyTitle(c, areaName, byKey),
    clusterKey: c.key,
    receipts: c.receipts,
  }));
  if (restTenths > 0 && (restTenths >= 0.15 * totalTenths || !stories.length)) {
    stories.push({ title: `Stabilise remaining hot spots in ${areaName}`, clusterKey: REMAINDER_KEY, receipts: rest });
  }
  return stories;
}

function storyTitle(c: Cluster, areaName: string, byKey: Map<string, Item>): string {
  const [kind, ...rest] = c.key.split(':');
  const name = rest.join(':');
  if (kind === 'label') return `Rework ${name.replace(/[-_]+/g, ' ').trim()} in ${areaName}`;
  if (kind !== 'token') return `Rework ${name} in ${areaName}`;
  // a second word that most of the cluster's summaries share makes the phrase ("refund webhook")
  const summaries = c.receipts.map((x) => byKey.get(x.issueKey)?.summary ?? x.summary);
  const counts = new Map<string, number>();
  for (const s of summaries) for (const t of tokenize(s)) if (t !== name) counts.set(t, (counts.get(t) ?? 0) + 1);
  const second = [...counts.entries()]
    .filter(([t, k]) => k >= 2 && k >= 0.6 * summaries.length && !tokenize(areaName).includes(t))
    .sort((a, b) => b[1] - a[1] || cmp(a[0], b[0]))[0]?.[0];
  let words = [name];
  if (second) {
    const pos = (t: string): number => {
      let s = 0;
      let k = 0;
      for (const sum of summaries) {
        const i = tokenOrder(sum).indexOf(t);
        if (i >= 0) {
          s += i;
          k++;
        }
      }
      return k ? s / k : 0;
    };
    words = pos(second) < pos(name) ? [second, name] : [name, second];
  }
  return `Rework ${words.join(' ')} handling in ${areaName}`;
}
