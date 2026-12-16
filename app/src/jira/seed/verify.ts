// The selfcheck step "TIDE's synced map equals the bundled map": the map the real adapter built from the sample project
// in the judge's Jira, against the bundled sample computed at the same anchor and clock. Receipts are not compared
// (their keys are TIDE's own); every number is.
import { computeMap, standardPeriodKeys } from '../../engine';
import type { AreaResult, MapResult } from '../../engine/types';
import { loadSample, sampleSettings } from '../../sample';
import { settingsFor, settingsHash } from '../../storage/config';
import type { Kv } from '../../storage/kvs';
import { KV } from '../../storage/kvs';
import type { Repo } from '../../storage/repo';
import { loadSettings } from '../../storage/settings';

function summary(a: AreaResult) {
  const t = a.featureTax;
  return {
    leak: a.leak.hours,
    bugs: a.unplanned.bugs.hours,
    incidents: a.unplanned.incidents.hours,
    reopened: a.unplanned.reopened.hours,
    unplanned: a.unplanned.total.hours,
    // the 80% range comes from a seeded bootstrap whose draws follow the order of the facts (TIDE's ids differ), so it is compared with a tolerance below
    featureTax: { status: t.status, n: t.n, multiplier: t.multiplier ?? null, excess: t.excess.hours },
    invested: a.invested.hours,
    allHours: a.allHours,
    leakShare: a.leakShare,
    issueCount: a.issueCount,
    hoursSource: a.leak.hoursSource,
    weeklyLeak: a.weekly.map((w) => w.leak),
  };
}

function walk(a: unknown, b: unknown, path: string, out: string[], limit: number, loose: boolean): void {
  if (out.length >= limit || a === b) return;
  // a site outside UTC counts the estimate working day 09:00-17:00 in its own time zone, which moves a slice by the offset
  // across a reopen or a period edge: up to a couple of hours or two percent of a number
  if (loose && typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.max(a <= 1 && b <= 1 ? 0.01 : 2, 0.02 * Math.abs(a))) return;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out, limit, loose);
    return;
  }
  out.push(`${path}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}

/** Differences between a map synced from the sample project and the bundled sample at `anchor` (empty = equal). */
export function diffSampleMap(synced: MapResult, anchor: string, limit = 20, loose = false): string[] {
  const bundled = computeMap(loadSample(anchor), sampleSettings(), synced.period.key, synced.computedAt, { dataset: 'sample' });
  const shape = (m: MapResult) => ({ totals: m.totals, areas: Object.fromEntries(m.areas.map((a) => [a.area.id, summary(a)])) });
  const out: string[] = [];
  walk(shape(bundled), shape(synced), '', out, limit, loose);
  const rangeOf = (m: MapResult) => new Map(m.areas.map((a) => [a.area.id, a.featureTax]));
  const b = rangeOf(bundled);
  for (const [id, t] of rangeOf(synced)) {
    const w = b.get(id);
    for (const k of ['low', 'high'] as const) {
      if (Math.abs((t[k] ?? 0) - (w?.[k] ?? 0)) > Math.max(0.3, 0.12 * Math.abs(w?.[k] ?? 0))) out.push(`areas.${id}.featureTax.${k}: ${w?.[k]} != ${t[k]}`);
    }
  }
  return out;
}

/** Selfcheck step. Skipped (not failed) when the sample is not in Jira. Throws with the differences otherwise. */
export async function verifySeededSample(kv: Kv, repo: Repo, now: string): Promise<string> {
  const seed = await kv.get<{ state?: string; anchor?: string; utcOffsetMinutes?: number }>(KV.seed);
  if (seed?.state !== 'done' || !seed.anchor) return 'skipped: the sample project is not in this Jira';
  const hash = settingsHash(settingsFor('sample', await loadSettings(kv)));
  const keys = standardPeriodKeys(now);
  const problems: string[] = [];
  for (const key of keys) {
    const map = await repo.getSnapshot('sample', key, hash);
    if (!map) {
      problems.push(`${key}: no synced map`);
      continue;
    }
    for (const d of diffSampleMap(map, seed.anchor, 5, (seed.utcOffsetMinutes ?? 0) !== 0)) problems.push(`${key}.${d}`);
  }
  if (problems.length) throw new Error(`${problems.length} differences: ${problems.slice(0, 5).join('; ')}`);
  return `${keys.length} periods: every area's numbers equal the bundled sample`;
}
