// The bundled sample product "Quayside": a year of a small team's Jira, as engine input. No Jira calls, no storage.
import type { DebtNote, IssueFact, ReworkCase, Settings } from '../engine/types';
import type { SampleFile } from './format';
import { anchorOf, buildCases, buildDebtNotes, buildFacts } from './build';
import data from './tidepool.json';

const file = data as unknown as SampleFile;

export { anchorOf } from './build';
export type { SampleFile, SampleIssue } from './format';

/** The sample's issues with their dates placed relative to `anchor` (an ISO instant: the Monday 00:00 UTC of the current week). */
export function loadSample(anchor: string): IssueFact[] {
  return buildFacts(file, anchor);
}

/**
 * The two past rework cases on the sample timeline (one recovering its cost, one inconclusive). Their `verdict` is a placeholder:
 * run the engine's `verdict(case, weekly, now)` to get the real one. Case rows carry `reworkDoneAt` for that call.
 */
export function loadSampleCases(anchor: string): (ReworkCase & { reworkDoneAt: string; actualCostHours: number })[] {
  const cases = buildCases(file, anchor);
  const facts = buildFacts(file, anchor);
  return cases.map((c) => {
    const epic = file.epics.find((e) => e.key === c.epicKey);
    const doneAt = new Date(Date.parse(anchor) + Math.round((epic?.doneDay ?? 0) * 86_400_000)).toISOString();
    let seconds = 0;
    for (const f of facts) if (f.epicKey === c.epicKey) for (const s of f.slices) seconds += s.seconds;
    return { ...c, reworkDoneAt: doneAt, actualCostHours: Math.round(seconds / 360) / 10 };
  });
}

export function loadSampleDebtNotes(anchor: string): DebtNote[] {
  return buildDebtNotes(file, anchor);
}

/** Everything a seeder needs: epics, people, areas and the raw issues with the sample ids. */
export function sampleSource(): SampleFile {
  return file;
}

export const SAMPLE_PRODUCT = file.product;

/** Settings the sample is analysed with: areas from components, the usual kind mapping, the usual after-window. */
export function sampleSettings(): Settings {
  return {
    version: 1,
    projectKeys: [],
    lookbackDays: 365,
    areaSource: 'auto',
    kindMap: {
      feature: { types: ['Story', 'Improvement', 'Feature', 'New Feature'], labels: [] },
      bug: { types: ['Bug', 'Defect'], labels: [] },
      incident: { types: ['Incident'], labels: ['incident', 'postmortem'] },
      debt: { types: ['Tech debt'], labels: ['tech-debt', 'techdebt', 'debt', 'refactor', 'refactoring'] },
      other: { types: [], labels: [] },
    },
    defaultPeriod: 'last-90d',
    afterWindowWeeks: 6,
  };
}
