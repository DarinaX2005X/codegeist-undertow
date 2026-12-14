// Turning stored facts into maps: the standard periods and the weekly series after a sync, and any single period on
// demand (a custom range, or a standard one after a settings change). One place, so a sync and a viewer get the same map.
import { computeMap } from '../engine/map';
import { standardPeriodKeys } from '../engine/period';
import type { DatasetId, IssueFact, MapResult, PeriodKey, Settings } from '../engine/types';
import { DAY, toDateOnly, toMs } from '../engine/util';
import { settingsFor, settingsHash } from '../storage/config';
import type { Repo } from '../storage/repo';

export interface MapInputs {
  dataset: DatasetId;
  facts: readonly IssueFact[];
  /** The user's settings; the sample's own are applied by `settingsFor`. */
  settings: Settings;
  now: string;
  syncVersion: number;
  notes: string[];
}

export function mapFor(inp: MapInputs, period: PeriodKey): MapResult {
  return computeMap(inp.facts, settingsFor(inp.dataset, inp.settings), period, inp.now, { dataset: inp.dataset, syncVersion: inp.syncVersion, notes: inp.notes });
}

/** Computes one period and stores it as the snapshot for the current settings. */
export async function computeAndStore(repo: Repo, inp: MapInputs, period: PeriodKey): Promise<MapResult> {
  const map = mapFor(inp, period);
  await repo.putSnapshot(inp.dataset, settingsHash(settingsFor(inp.dataset, inp.settings)), map);
  return map;
}

/** The standard periods, then the weekly series of every area over the lookback (at most a year of weeks). */
export async function writeSnapshots(repo: Repo, inp: MapInputs, lookbackDays: number): Promise<void> {
  for (const key of standardPeriodKeys(inp.now)) await computeAndStore(repo, inp, key);
  // the weekly series ends at today, or at the project's last activity when that is long past (an archived project)
  const latest = lastActivityMs(inp.facts);
  const end = latest !== undefined && toMs(inp.now) - latest > 30 * DAY ? latest : toMs(inp.now);
  const to = toDateOnly(end);
  const from = toDateOnly(end - Math.min(Math.max(lookbackDays, 90), 366) * DAY);
  const weekly = mapFor(inp, `custom:${from}_${to}`);
  await repo.replaceWeekly(
    inp.dataset,
    weekly.areas.flatMap((a) => a.weekly.map((w) => ({ areaId: a.area.id, ...w }))),
  );
}

/** The newest worklog or finish date among the facts, in ms. */
export function lastActivityMs(facts: readonly IssueFact[]): number | undefined {
  let last: number | undefined;
  for (const f of facts) {
    for (const s of f.slices) {
      const t = toMs(s.started);
      if (last === undefined || t > last) last = t;
    }
    if (f.doneAt) {
      const t = toMs(f.doneAt);
      if (last === undefined || t > last) last = t;
    }
  }
  return last;
}
