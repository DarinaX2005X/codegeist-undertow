import { computeMap, similarIssues } from '../engine';
import { anchorOf, loadSample, sampleSettings } from '../sample';
const now = new Date().toISOString();
const facts = loadSample(anchorOf(now));
const s = sampleSettings();
for (const p of ['last-90d', 'last-30d', 'last-180d'] as const) {
  const m = computeMap(facts, s, p, now);
  console.log('---', p);
  const ranked = m.areas.filter((a) => a.area.source !== 'none');
  for (const [i, a] of ranked.entries()) {
    const others = ranked.filter((x) => x !== a && x.allHours > 0).map((x) => x.leakShare).sort((a, b) => a - b);
    const med = others.length % 2 ? others[(others.length - 1) / 2]! : (others[others.length / 2 - 1]! + others[others.length / 2]!) / 2;
    console.log(String(i + 1), a.area.id.padEnd(14), 'leak', a.leak.hours.toFixed(1).padStart(6), 'share', (a.leakShare * 100).toFixed(1).padStart(5), '% typical', (med * 100).toFixed(1), 'x', (a.leakShare / med).toFixed(2), 'tax', a.featureTax.status, a.featureTax.multiplier?.toFixed(2) ?? '-');
  }
}
const m = computeMap(facts, s, 'last-90d', now);
const f = facts.find((x) => x.areas[0] === 'payments' && x.kind === 'bug')!;
console.log(f.key, f.summary, similarIssues(f.summary, facts, 'payments', 3, { settings: s, excludeKey: f.key }).map((r) => `${r.issueKey} ${r.contribution} ${r.summary}`));
