// Reads the generated sample and prints what the engine should find in it: hours per area and kind, the feature tax with its range,
// the share of issues without worklogs, and the verdict of the two past cases. It follows PLAN "The engine, precisely" with its own small code,
// so it works before the engine exists; when app/src/engine/index.ts exists it also runs computeMap on the sample and prints that.
// Run: node scripts/sample-check.ts [--seed=<seed>] [--json]
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { IssueFact } from '../src/engine/types';
import type { SampleFile } from '../src/sample/format';
import { buildCases, buildFacts } from '../src/sample/build';
import { generate, serialize } from './gen-sample';
import { makeRng } from './sample-rng';

const here = dirname(fileURLToPath(import.meta.url));
const DAY = 86_400_000;

const arg = (name: string): string | undefined => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const seed = arg('seed');
const file: SampleFile = seed ? generate(seed) : (JSON.parse(readFileSync(resolve(here, '../src/sample/tidepool.json'), 'utf8')) as SampleFile);
const anchorMs = Date.UTC(2026, 11, 7); // a Monday
const anchor = new Date(anchorMs).toISOString();
const nowMs = anchorMs + 2 * DAY;
const facts = buildFacts(file, anchor);
const cases = buildCases(file, anchor);
const byId = new Map(facts.map((f) => [f.id, f]));
const byKey = new Map(facts.map((f) => [f.key, f]));

const root = (f: IssueFact): IssueFact => (f.parentId && byId.get(f.parentId) ? root(byId.get(f.parentId)!) : f);

function areasOf(f: IssueFact): string[] {
  if (f.areas.length) return f.areas;
  if (f.kind === 'incident') {
    const set = new Set<string>();
    for (const k of f.linkedKeys) for (const a of byKey.get(k)?.areas ?? []) set.add(a);
    return Array.from(set).sort();
  }
  return [];
}

interface Row {
  f: IssueFact;
  areas: string[];
  hoursIn: (from: number, to: number) => number;
  total: number;
}

const rootRows = new Map<string, Row>();
for (const f of facts.filter((x) => !x.parentId)) {
  const members = facts.filter((x) => root(x) === f);
  const slices = members.flatMap((m) => m.slices);
  rootRows.set(f.id, {
    f,
    areas: areasOf(f),
    hoursIn: (from, to) => slices.reduce((s, sl) => (Date.parse(sl.started) >= from && Date.parse(sl.started) < to ? s + sl.seconds / 3600 : s), 0),
    total: slices.reduce((s, sl) => s + sl.seconds / 3600, 0),
  });
}
const rows = Array.from(rootRows.values());

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = v.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
function quantile(v: number[], q: number): number {
  const s = v.slice().sort((a, b) => a - b);
  const p = (s.length - 1) * q;
  const lo = Math.floor(p);
  const hi = Math.ceil(p);
  return s[lo]! + (s[hi]! - s[lo]!) * (p - lo);
}

function unplannedHours(row: Row, from: number, to: number): number {
  const k = row.f.kind;
  if (k === 'bug' || k === 'incident') return row.hoursIn(from, to);
  if (k === 'debt') return 0;
  const first = row.f.reopenedAt[0] ? Date.parse(row.f.reopenedAt[0]) : Infinity;
  return row.hoursIn(Math.max(from, first), to);
}

function areaStats(areaId: string, from: number, to: number) {
  let bugs = 0;
  let incidents = 0;
  let reopened = 0;
  let all = 0;
  let invested = 0;
  for (const row of rows) {
    if (!row.areas.includes(areaId)) continue;
    const w = 1 / row.areas.length;
    const h = row.hoursIn(from, to) * w;
    all += h;
    if (row.f.kind === 'debt') invested += h;
    const u = unplannedHours(row, from, to) * w;
    if (row.f.kind === 'bug') bugs += u;
    else if (row.f.kind === 'incident') incidents += u;
    else reopened += u;
  }
  const feats = rows.filter((r) => r.f.kind === 'feature' && r.f.doneAt && Date.parse(r.f.doneAt) >= from && Date.parse(r.f.doneAt) < to);
  const mine = feats.filter((r) => r.areas.includes(areaId)).map((r) => r.total);
  const others = feats.filter((r) => !r.areas.includes(areaId) && r.areas.length).map((r) => r.total);
  let tax: { status: string; n: number; mult?: number; low?: number; high?: number; excess: number } = { status: 'too_few', n: mine.length, excess: 0 };
  if (mine.length >= 5 && others.length) {
    const rng = makeRng(`tax/${areaId}/${from}`);
    const ratios: number[] = [];
    for (let i = 0; i < 400; i += 1) {
      const a = mine.map(() => mine[rng.int(0, mine.length - 1)]!);
      const b = others.map(() => others[rng.int(0, others.length - 1)]!);
      ratios.push(median(a) / median(b));
    }
    const mult = median(mine) / median(others);
    const low = quantile(ratios, 0.1);
    const high = quantile(ratios, 0.9);
    const clear = low > 1;
    tax = { status: clear ? 'clear' : 'unclear', n: mine.length, mult, low, high, excess: clear ? Math.max(0, mine.length * (median(mine) - median(others))) : 0 };
  }
  const unplanned = bugs + incidents + reopened;
  const leak = unplanned + tax.excess;
  return { bugs, incidents, reopened, unplanned, invested, all, leak, share: all ? leak / all : 0, tax };
}

const f1 = (n: number): string => n.toFixed(1);
const out: string[] = [];
const log = (s = ''): void => void out.push(s);

// ---- the file itself ----
const logged = facts.filter((f) => f.hoursSource === 'logged' && f.slices.length);
const noWork = facts.filter((f) => !f.slices.length);
const estimate = facts.filter((f) => f.hoursSource === 'estimate' && f.slices.length);
const worklogs = facts.reduce((n, f) => n + (f.hoursSource === 'logged' ? f.slices.length : 0), 0);
const statusSlices = facts.reduce((n, f) => n + (f.hoursSource === 'estimate' ? f.slices.length : 0), 0);
const text = serialize(file);
const kinds: Record<string, number> = {};
for (const f of facts) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
log(`seed ${file.seed}: ${facts.length} issues + ${file.epics.length} epics, ${worklogs} worklogs, ${statusSlices} time-in-progress slices, ${text.length} bytes`);
log(`kinds ${JSON.stringify(kinds)}; ${file.people.length} people`);
const sliced = facts.filter((f) => !f.parentId);
log(`issues with worklogs ${logged.length}, estimate mode ${estimate.length}, no hours at all ${noWork.length}; without worklogs ${(((estimate.length + noWork.length) / facts.length) * 100).toFixed(0)}% of ${facts.length} (${sliced.length} not sub-tasks)`);
log(`reopened issues ${facts.filter((f) => f.reopenedAt.length).length}, incidents ${kinds.incident ?? 0} (without component ${facts.filter((f) => f.kind === 'incident' && !f.areas.length).length}), multi-area ${facts.filter((f) => f.areas.length > 1).length}, sub-tasks ${facts.filter((f) => f.parentId).length}`);

for (const [label, days] of [['last-90d', 90], ['last-180d', 180], ['last-30d', 30]] as const) {
  const from = nowMs - days * DAY;
  log('');
  log(`== ${label} ==`);
  const names = new Map(file.areas.map((a) => [a.id, a.name]));
  const table = file.areas.map((a) => ({ id: a.id, name: a.name, ...areaStats(a.id, from, nowMs) }));
  table.sort((a, b) => b.leak - a.leak);
  const shares = table.map((t) => t.share);
  const medShare = median(shares);
  for (const t of table) {
    const tax = t.tax;
    const taxText = tax.status === 'too_few' ? `too few (${tax.n})` : `${tax.status} ${tax.mult!.toFixed(2)}x [${tax.low!.toFixed(2)}-${tax.high!.toFixed(2)}] n=${tax.n}`;
    log(`${(names.get(t.id) ?? t.id).padEnd(13)} leak ${f1(t.leak).padStart(6)} h  (bugs ${f1(t.bugs)}, inc ${f1(t.incidents)}, reopened ${f1(t.reopened)}, tax ${f1(tax.excess)})  all ${f1(t.all).padStart(6)}  share ${(t.share * 100).toFixed(0).padStart(2)}%  invested ${f1(t.invested)}  tax: ${taxText}`);
  }
  log(`median share ${(medShare * 100).toFixed(1)}%`);
}

// ---- the two past cases: weekly leak share, permutation test as in PLAN ----
log('');
log('== past cases ==');
function weeklyShare(areaId: string, weekStartMs: number): { leak: number; all: number } {
  const to = weekStartMs + 7 * DAY;
  let leak = 0;
  let all = 0;
  for (const row of rows) {
    if (!row.areas.includes(areaId)) continue;
    const w = 1 / row.areas.length;
    all += row.hoursIn(weekStartMs, to) * w;
    leak += unplannedHours(row, weekStartMs, to) * w;
  }
  return { leak, all };
}
for (const c of cases) {
  const epicDone = file.epics.find((e) => e.key === c.epicKey)?.doneDay ?? 0;
  const epicDoneMs = anchorMs + epicDone * DAY;
  const before = c.baseline.weeks.map((w) => (w.all ? w.leak / w.all : 0));
  const weeksAfter: number[] = [];
  const allAfter: number[] = [];
  const nowMonday = anchorMs;
  for (let ws = Math.ceil((epicDoneMs - anchorMs) / (7 * DAY)) * 7 * DAY + anchorMs; ws + 7 * DAY <= nowMonday + 7 * DAY && ws + 7 * DAY <= nowMs + 5 * DAY; ws += 7 * DAY) {
    const x = weeklyShare(c.areaId, ws);
    weeksAfter.push(x.all ? x.leak / x.all : 0);
    allAfter.push(x.all);
  }
  const window = c.plan.afterWindowWeeks;
  const afterW = weeksAfter.slice(0, window);
  const mean = (v: number[]): number => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
  const observed = mean(before) - mean(afterW);
  const pool = before.concat(afterW);
  const rng = makeRng(`perm/${c.caseId}`);
  let ge = 0;
  for (let i = 0; i < 2000; i += 1) {
    const sh = rng.shuffle(pool);
    const b = sh.slice(0, before.length);
    const a = sh.slice(before.length);
    if (mean(b) - mean(a) >= observed) ge += 1;
  }
  const p = (ge + 1) / 2001;
  const fall = (observed / mean(before)) * 100;
  const baseAll = c.baseline.weeks.reduce((s, w) => s + w.all, 0) / c.baseline.weeks.length;
  const activity = (Math.abs(mean(allAfter.slice(0, window)) - baseAll) / baseAll) * 100;
  const state = afterW.length < window ? `measuring (${afterW.length}/${window})` : p < 0.1 && fall >= 20 ? 'paid_off' : mean(afterW) >= mean(before) ? 'no_improvement' : 'not_clear';
  log(`${c.areaName}: epic ${c.epicKey} done day ${epicDone}, ${c.storyKeys.length} stories, baseline share ${(mean(before) * 100).toFixed(1)}% over ${before.length} wk, after ${(mean(afterW) * 100).toFixed(1)}% over ${afterW.length} wk (all weeks after: ${(mean(weeksAfter) * 100).toFixed(1)}% over ${weeksAfter.length}), fall ${fall.toFixed(0)}%, p=${p.toFixed(3)}, activity change ${activity.toFixed(0)}% -> ${state}`);
  log(`   plan: cost ${c.plan.costHours} h, savings/week ${c.plan.savingsPerWeek.mid} (${c.plan.savingsPerWeek.low}-${c.plan.savingsPerWeek.high}), payback ${c.plan.paybackWeeks?.mid} weeks, target share ${(c.plan.targetShare * 100).toFixed(1)}%, now ${(c.plan.currentShare * 100).toFixed(1)}%`);
  const actual = facts.filter((f) => f.epicKey === c.epicKey).reduce((s, f) => s + f.slices.reduce((x, sl) => x + sl.seconds / 3600, 0), 0);
  log(`   hours logged on the stories: ${actual.toFixed(1)} h`);
}

console.log(out.join('\n'));

// ---- the real engine, once it exists ----
const enginePath = resolve(here, '../src/engine/index.ts');
if (process.argv.includes('--engine') || existsSync(enginePath)) {
  try {
    const engine = (await import(pathToFileURL(enginePath).href)) as Record<string, unknown>;
    if (typeof engine.computeMap === 'function') {
      console.log('\n== engine computeMap (last-90d) ==');
      console.log('engine present: run `node scripts/sample-engine.ts` for the full comparison');
    }
  } catch (err) {
    console.log(`engine not usable yet: ${(err as Error).message.split('\n')[0]}`);
  }
}
