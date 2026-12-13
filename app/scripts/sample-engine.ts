// Runs the real engine on the bundled sample and prints the story it finds.
// Run: npx tsx scripts/sample-engine.ts [--now=2026-12-09T12:00:00Z]
import { computeMap, verdict } from '../src/engine';
import { anchorOf, loadSample, loadSampleCases, sampleSettings } from '../src/sample';

const nowArg = process.argv.find((a) => a.startsWith('--now='))?.split('=')[1];
const now = nowArg ?? new Date(Date.UTC(2026, 11, 9, 12)).toISOString();
const anchor = anchorOf(now);
const facts = loadSample(anchor);
const settings = sampleSettings();
const f1 = (n: number | undefined): string => (n === undefined ? '-' : n.toFixed(1));

for (const period of ['last-90d', 'last-180d'] as const) {
  const map = computeMap(facts, settings, period, now);
  console.log(`\n== ${period} (${map.period.label}) total leak ${map.totals.leak} h of ${map.totals.allHours} h, ${map.totals.issues} issues, source ${map.totals.hoursSource}`);
  for (const a of map.areas) {
    const t = a.featureTax;
    const tax = t.status === 'too_few' ? `too_few n=${t.n}` : `${t.status} ${t.multiplier}x [${t.low}-${t.high}] n=${t.n}`;
    console.log(`${a.area.name.padEnd(13)} leak ${f1(a.leak.hours).padStart(6)} (bugs ${f1(a.unplanned.bugs.hours)} inc ${f1(a.unplanned.incidents.hours)} reopened ${f1(a.unplanned.reopened.hours)} tax ${f1(t.excess.hours)}) all ${f1(a.allHours).padStart(6)} share ${(a.leakShare * 100).toFixed(0).padStart(2)}% invested ${f1(a.invested.hours)} src ${a.leak.hoursSource}/${Math.round(a.leak.loggedShare * 100)}% | ${tax}`);
  }
  if (period === 'last-90d') for (const n of map.notes) console.log(`note: ${n}`);
}

const wide = computeMap(facts, settings, 'last-180d', now);
const cases = loadSampleCases(anchor);
console.log('\n== past cases');
for (const c of cases) {
  const weekly = wide.areas.find((a) => a.area.id === c.areaId)?.weekly ?? [];
  const v = verdict(c, weekly, now);
  console.log(`${c.areaName}: ${v.state} week ${v.weeksAfter}/${v.windowWeeks}; before ${(v.beforeShare * 100).toFixed(1)}% after ${v.afterShare !== undefined ? (v.afterShare * 100).toFixed(1) + '%' : '-'} change ${v.changePct !== undefined ? (v.changePct * 100).toFixed(0) + '%' : '-'} p=${v.pValue} activityChanged=${v.activityChanged} saved ${v.realisedSavingsHours} h of ${v.actualCostHours} h`);
  console.log(`   ${v.sentence}`);
}
