// The built-in example uses one stable analysis date. Imported projects bypass this reader.
import { EXAMPLE_AS_OF as now } from '../sample/clock';
import { computeMap } from '../engine/map';
import { verdictFor } from '../engine/verdict';
import type { DebtNote, IssueFact, MapResult, PeriodKey, ReworkCase, Settings } from '../engine/types';

import { anchorOf, loadSample, loadSampleCases, loadSampleDebtNotes } from '../sample';
import { settingsFor, settingsHash } from '../storage/config';

const anchor = anchorOf(now);
let facts: IssueFact[] | undefined;
const mapMemo = new Map<string, MapResult>();
const casesMemo = new Map<string, ReworkCase[]>();

export function bundledFacts(): IssueFact[] {
  return facts ??= loadSample(anchor);
}

export function bundledMap(period: PeriodKey, user: Settings): MapResult {
  const s = settingsFor('sample', user);
  const key = `${period}|${settingsHash(s)}`;
  let m = mapMemo.get(key);
  if (!m) {
    if (mapMemo.size > 40) mapMemo.clear();
    m = computeMap(bundledFacts(), s, period, now, { dataset: 'sample', syncVersion: 0 });
    mapMemo.set(key, m);
  }
  return m;
}

/** The sample's two past cases with their verdicts worked out by the engine on the sample's own timeline. */
export function bundledCases(user: Settings): ReworkCase[] {
  const s = settingsFor('sample', user);
  const key = `${settingsHash(s)}`;
  let list = casesMemo.get(key);
  if (!list) {
    casesMemo.clear();
    const facts = bundledFacts();
    list = loadSampleCases(anchor).map((c) => ({ ...c, verdict: verdictFor(c, facts, s, now) }));
    casesMemo.set(key, list);
  }
  return list;
}

export function bundledNotes(): DebtNote[] {
  return loadSampleDebtNotes(anchor);
}
