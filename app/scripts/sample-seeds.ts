// Tries many seeds and tells how often the story holds. Run: npx tsx scripts/sample-seeds.ts [count] [prefix]
// A seed "fits" when: Payments leaks most with a clear feature tax from 10+ features, Search is unclear, Reporting has no case,
// the Checkout case reads paid_off and the Notifications case not_clear, about 30% of issues have no worklogs, and the file stays small.
import { computeMap, planCase, verdict } from '../src/engine';
import { buildCases, buildFacts } from '../src/sample/build';
import { sampleSettings } from '../src/sample';
import { generate, serialize } from './gen-sample';

const count = Number(process.argv[2] ?? 12);
const prefix = process.argv[3] ?? 'quayside';
const now = new Date(Date.UTC(2026, 11, 9, 12)).toISOString();
const anchor = new Date(Date.UTC(2026, 11, 7)).toISOString();
const settings = sampleSettings();
const tally: Record<string, number> = {};
const bump = (k: string): void => void (tally[k] = (tally[k] ?? 0) + 1);
let fits = 0;

for (let i = 0; i < count; i += 1) {
  const seed = `${prefix}-${i + 1}`;
  const file = generate(seed);
  const facts = buildFacts(file, anchor);
  const map = computeMap(facts, settings, 'last-90d', now);
  const wide = computeMap(facts, settings, 'last-180d', now);
  const top = map.areas[0]!;
  const search = map.areas.find((a) => a.area.id === 'search')!;
  const reporting = planCase(map, facts, 'reporting', settings);
  const states: Record<string, string> = {};
  for (const c of buildCases(file, anchor)) {
    const epic = file.epics.find((e) => e.key === c.epicKey)!;
    const doneAt = new Date(Date.parse(anchor) + (epic.doneDay ?? 0) * 86_400_000).toISOString();
    const weekly = wide.areas.find((a) => a.area.id === c.areaId)?.weekly ?? [];
    const v = verdict({ ...c, reworkDoneAt: doneAt } as never, weekly, now);
    states[c.areaId] = `${v.state}${v.changePct !== undefined ? ` ${(v.changePct * 100).toFixed(0)}% p=${v.pValue}` : ''}${v.activityChanged ? ' ACT' : ''}`;
  }
  const issues = file.issues.length + file.epics.length;
  const worklogs = file.issues.reduce((n, x) => n + (x.source === 'logged' ? x.slices.length : 0), 0);
  const noWl = file.issues.filter((x) => x.source === 'estimate').length / file.issues.length;
  const bytes = serialize(file).length;
  const ok =
    top.area.id === 'payments' &&
    top.featureTax.status === 'clear' &&
    top.featureTax.n >= 10 &&
    search.featureTax.status === 'unclear' &&
    (search.featureTax.multiplier ?? 0) >= 1.5 &&
    reporting.paybackWeeks === null &&
    states.checkout?.startsWith('paid_off') &&
    states.notifications?.startsWith('not_clear') &&
    !states.notifications?.includes('ACT') &&
    !states.checkout?.includes('ACT') &&
    worklogs <= 1950 &&
    issues <= 490 &&
    noWl >= 0.27 &&
    noWl <= 0.33;
  if (ok) fits += 1;
  console.log(`${ok ? 'FIT ' : '    '}${seed.padEnd(14)} ${top.area.id}(${top.leak.hours}h ${top.featureTax.status} ${top.featureTax.multiplier}x n=${top.featureTax.n}) search ${search.featureTax.status} n=${search.featureTax.n} reporting ${reporting.paybackWeeks === null ? 'typical' : 'case'} | checkout ${states.checkout} | notif ${states.notifications} | ${issues} issues ${worklogs} wl no-wl ${(noWl * 100).toFixed(0)}% ${Math.round(bytes / 1024)} KB`);
  if (top.area.id === 'payments') bump('payments top');
  if (search.featureTax.status === 'unclear') bump('search unclear');
  for (const s of Object.entries(states)) bump(`${s[0]}:${s[1].split(' ')[0]}`);
}
console.log(tally, `${fits}/${count} seeds fit`);
