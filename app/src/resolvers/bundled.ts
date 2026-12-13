// The bundled sample product, answered from memory with no Jira and no storage. Dates sit relative to the Monday of
// the current week, so it always looks current. Everything is memoised per hour: a cold start pays once.
import { computeMap } from '../engine/map';
import { verdictFor } from '../engine/verdict';
import type { DebtNote, IssueFact, MapResult, PeriodKey, ReworkCase, Settings } from '../engine/types';
import { mondayOf } from '../engine/util';
import { loadSample, loadSampleCases, loadSampleDebtNotes } from '../sample';
import { settingsFor, settingsHash } from '../storage/config';

export function sampleAnchor(now: string): string {
  return new Date(mondayOf(Date.parse(now))).toISOString();
}

const factsMemo = new Map<string, IssueFact[]>();
const mapMemo = new Map<string, MapResult>();
const casesMemo = new Map<string, ReworkCase[]>();

export function bundledFacts(now: string): IssueFact[] {
  const anchor = sampleAnchor(now);
  let f = factsMemo.get(anchor);
  if (!f) {
    factsMemo.clear();
    f = loadSample(anchor);
    factsMemo.set(anchor, f);
  }
  return f;
}

export function bundledMap(now: string, period: PeriodKey, user: Settings): MapResult {
  const s = settingsFor('sample', user);
  const key = `${now.slice(0, 13)}|${period}|${settingsHash(s)}`;
  let m = mapMemo.get(key);
  if (!m) {
    if (mapMemo.size > 40) mapMemo.clear();
    m = computeMap(bundledFacts(now), s, period, now, { dataset: 'sample', syncVersion: 0 });
    mapMemo.set(key, m);
  }
  return m;
}

/** The sample's two past cases with their verdicts worked out by the engine on the sample's own timeline. */
export function bundledCases(now: string, user: Settings): ReworkCase[] {
  const s = settingsFor('sample', user);
  const key = `${now.slice(0, 13)}|${settingsHash(s)}`;
  let list = casesMemo.get(key);
  if (!list) {
    casesMemo.clear();
    const facts = bundledFacts(now);
    list = loadSampleCases(sampleAnchor(now)).map((c) => ({ ...c, verdict: verdictFor(c, facts, s, now) }));
    casesMemo.set(key, list);
  }
  return list;
}

export function bundledNotes(now: string): DebtNote[] {
  return loadSampleDebtNotes(sampleAnchor(now));
}
