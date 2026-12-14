import { computeMap, similarIssues } from '../engine';
import { anchorOf, loadSample, sampleSettings } from '../sample';
const now = new Date().toISOString();
const facts = loadSample(anchorOf(now));
const s = sampleSettings();
const pay = facts.filter((x) => x.areas[0] === 'payments');
console.log(pay.length, 'payments issues');
let withSim = 0;
for (const f of pay.slice(0, 80)) {
  const sim = similarIssues(f.summary, facts, 'payments', 3, { settings: s, excludeKey: f.key });
  if (sim.length) withSim++;
  if (sim.length) console.log(f.key, f.kind, '|', f.summary, '=>', sim.map((r) => `${r.issueKey} ${r.contribution}h "${r.summary}"`).join(' ; '));
}
console.log('with similar', withSim, 'of', Math.min(80, pay.length));
const rep = facts.filter((x) => x.areas[0] === 'reporting').slice(0, 4);
for (const f of rep) console.log(f.key, f.kind, f.summary, similarIssues(f.summary, facts, 'reporting', 3, { settings: s, excludeKey: f.key }).length);
