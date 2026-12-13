// Golden answers of the engine on the bundled sample at a fixed anchor and clock. Written to sample-golden.json only by
// `npm run sample:golden`; the golden test and the selfcheck compare a fresh computation with that file.
import { computeMap } from '../map';
import { planCase } from '../plan';
import { similarIssues } from '../similar';
import { verdictFor } from '../verdict';
import { standardPeriodKeys } from '../period';
import { hashHex } from '../util';
import type { AreaResult, MapResult, PeriodKey } from '../types';
import { loadSample, loadSampleCases, sampleSettings } from '../../sample/index';

export const GOLDEN_ANCHOR = '2026-12-07T00:00:00.000Z';
export const GOLDEN_NOW = '2026-12-09T12:00:00.000Z';
export const GOLDEN_SIMILAR_QUERY = 'Refund webhook retried after a timeout from the payment gateway';

export function goldenPeriods(): PeriodKey[] {
  return standardPeriodKeys(GOLDEN_NOW);
}

function areaSummary(a: AreaResult) {
  const t = a.featureTax;
  return {
    id: a.area.id,
    leak: a.leak.hours,
    bugs: a.unplanned.bugs.hours,
    incidents: a.unplanned.incidents.hours,
    reopened: a.unplanned.reopened.hours,
    unplanned: a.unplanned.total.hours,
    featureTax: { status: t.status, n: t.n, multiplier: t.multiplier ?? null, low: t.low ?? null, high: t.high ?? null, excess: t.excess.hours, perPoint: t.perPoint },
    invested: a.invested.hours,
    allHours: a.allHours,
    leakShare: a.leakShare,
    issueCount: a.issueCount,
    hoursSource: a.leak.hoursSource,
    loggedShare: a.leak.loggedShare,
    receipts: a.leak.receipts.length,
    weeklyLeak: a.weekly.map((w) => w.leak),
  };
}

export function sampleMaps(): MapResult[] {
  const facts = loadSample(GOLDEN_ANCHOR);
  return goldenPeriods().map((p) => computeMap(facts, sampleSettings(), p, GOLDEN_NOW, { dataset: 'sample' }));
}

/** Everything the golden file holds, computed now. */
export function sampleGolden() {
  const facts = loadSample(GOLDEN_ANCHOR);
  const settings = sampleSettings();
  const maps = sampleMaps();
  const periods: Record<string, unknown> = {};
  for (const m of maps) {
    periods[m.period.key] = {
      label: m.period.label,
      totals: m.totals,
      notes: m.notes,
      areas: m.areas.map(areaSummary),
      // fingerprint of the whole map with every receipt and weekly point: any change anywhere shows up here
      fullHash: hashHex(JSON.stringify(m)),
    };
  }
  const ninety = maps.find((m) => m.period.key === 'last-90d');
  const worst = ninety?.areas[0];
  const plan = ninety && worst ? planCase(ninety, facts, worst.area.id, settings) : null;
  const typical = ninety?.areas.filter((a) => a.area.id !== 'no-area').map((a) => ({ id: a.area.id, caseOpen: planCase(ninety, facts, a.area.id, settings).paybackWeeks !== null }));
  return {
    anchor: GOLDEN_ANCHOR,
    now: GOLDEN_NOW,
    periods,
    plan: plan && {
      areaId: plan.areaId,
      stories: plan.stories.map((s) => ({ title: s.title, clusterKey: s.clusterKey, costHours: s.costHours, issues: s.receipts.map((r) => r.issueKey) })),
      costHours: plan.costHours,
      savingsPerWeek: plan.savingsPerWeek,
      paybackWeeks: plan.paybackWeeks,
      targetShare: plan.targetShare,
      currentShare: plan.currentShare,
    },
    caseOpen: typical,
    cases: loadSampleCases(GOLDEN_ANCHOR).map((c) => {
      const v = verdictFor(c, facts, settings, GOLDEN_NOW);
      return { caseId: c.caseId, areaId: c.areaId, ...v };
    }),
    similar: similarIssues(GOLDEN_SIMILAR_QUERY, facts, 'payments', 3, { settings }).map((r) => ({ issueKey: r.issueKey, reason: r.reason })),
  };
}

export type Golden = ReturnType<typeof sampleGolden>;

/** Paths where two golden objects differ (at most `limit`), e.g. "periods.last-90d.areas.0.leak: 254.7 != 251.2". */
export function diffGolden(expected: unknown, actual: unknown, limit = 20): string[] {
  const out: string[] = [];
  const walk = (a: unknown, b: unknown, path: string): void => {
    if (out.length >= limit) return;
    if (a === b) return;
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
      for (const k of keys) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k);
      return;
    }
    out.push(`${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  };
  walk(expected, actual, '');
  return out;
}
