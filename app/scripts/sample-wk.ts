import { computeMap } from '../src/engine';
import { buildCases, buildFacts } from '../src/sample/build';
import { sampleSettings } from '../src/sample';
import { generate } from './gen-sample';
const seed = process.argv[2] ?? 'quayside-2026';
const now = new Date(Date.UTC(2026, 11, 9, 12)).toISOString();
const anchor = new Date(Date.UTC(2026, 11, 7)).toISOString();
const file = generate(seed);
const facts = buildFacts(file, anchor);
const m = computeMap(facts, sampleSettings(), 'custom:2026-01-05_2026-12-09', now);
for (const c of buildCases(file, anchor)) {
  const a = m.areas.find((x) => x.area.id === c.areaId)!;
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
  console.log(c.areaName, 'created', c.createdAt.slice(0, 10), 'baseline all/wk', mean(c.baseline.weeks.map((w) => w.all)).toFixed(1), 'share', mean(c.baseline.weeks.filter(w=>w.all>0).map((w) => w.leak / w.all)).toFixed(2));
  console.log(' weekly', a.weekly.slice(-26).map((w) => `${w.weekStart.slice(5)}:${w.leak}/${w.all}`).join(' '));
}
