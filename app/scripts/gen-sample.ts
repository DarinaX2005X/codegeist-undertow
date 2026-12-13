// Generates app/src/sample/tidepool.json: a year of "Quayside", a storefront platform for independent retailers.
// Run: node scripts/gen-sample.ts            (writes the file)
//      node scripts/gen-sample.ts --check    (fails if the committed file differs from what the generator produces)
// Seed: SAMPLE_SEED env var, default below. Same seed gives a byte-identical file.
//
// Nothing in the output is placed by hand. What the data says comes from the rules below:
//  - every area has a profile (how many features it ships, how long a feature takes there, how many bugs, how fast bugs grow);
//  - bugs, incidents and reopens are drawn from those profiles, work is logged by people who log with different discipline;
//  - two areas have a rework in their past: the bugs of the targeted themes become rarer after it, by an effect that differs per area.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { CasePlan, PeriodKey } from '../src/engine/types';
import { computeMap, planCase } from '../src/engine';
import { buildFacts } from '../src/sample/build';
import { sampleSettings } from '../src/sample';
import type { SampleArea, SampleDebtNote, SampleEpic, SampleFile, SampleIssue, SampleSlice } from '../src/sample/format';
import { makeRng } from './sample-rng';
import type { Rng } from './sample-rng';
import { AREAS, DEBT_NOTES, NUMBER_SLOTS, OTHER_TASKS, PEOPLE, SLOTS, SUBTASK_PARTS, SUFFIXES } from './sample-content';
import type { AreaProfile } from './sample-content';

export const DEFAULT_SEED = 'quayside-97';

const Y0 = -364; // first day of the year of history, offset from the anchor (Monday of the current week)
const LAST_WORKED = -2; // nothing is logged after this day: the current week has just begun
const BASE_FEATURE_HOURS = 16; // median hours of an ordinary feature in this product
const SRE = 7;
const QA = 8;
const OPS_PREFIX = 'OPS';
const OPS_START = 1038;

interface ReworkSpec {
  areaId: string;
  doneWeeksAgo: number;
  buildWeeks: number;
  themes: string[];
  /** Share of the targeted bugs that still appear after the rework (1 = nothing changed). */
  effect: number;
  /** How much heavier the targeted themes were before the rework (the debt that made it worth doing). */
  surge: number;
  epic: string;
  /** Weeks the after-check will look at. */
  afterWindowWeeks: number;
  pageTitle: string;
}

const REWORKS: ReworkSpec[] = [
  {
    areaId: 'checkout',
    doneWeeksAgo: 10,
    buildWeeks: 7,
    themes: ['promos', 'cart', 'shipping'],
    effect: 0.15,
    surge: 1.8,
    epic: 'Rework: cart pricing and promo rules',
    afterWindowWeeks: 8,
    pageTitle: 'Rework case: Checkout, cart pricing and promo rules',
  },
  {
    areaId: 'notifications',
    doneWeeksAgo: 9,
    buildWeeks: 6,
    themes: ['email', 'push'],
    effect: 0.7,
    surge: 1.4,
    epic: 'Rework: notification delivery pipeline',
    afterWindowWeeks: 6,
    pageTitle: 'Rework case: Notifications, delivery pipeline',
  },
];

const NEIGHBOUR: Record<string, string> = {
  payments: 'checkout',
  checkout: 'payments',
  search: 'checkout',
  notifications: 'mobile-sync',
  auth: 'admin',
  onboarding: 'admin',
  reporting: 'payments',
  'mobile-sync': 'notifications',
  admin: 'auth',
};

interface EpicDraft {
  summary: string;
  areaId: string;
  prefix: string;
  labels: string[];
  created: number;
  done?: number;
  key?: string;
  features: Draft[];
  rework?: boolean;
}

interface Draft {
  uid: number;
  prefix: string;
  kind: SampleIssue['kind'];
  type: string;
  summary: string;
  theme?: string;
  labels: string[];
  areaIds: string[];
  components: string[];
  /** Areas the work really belongs to, used only by this generator's own bookkeeping (an incident without a component still has one). */
  trueAreas: string[];
  epic?: EpicDraft;
  parent?: Draft;
  created: number;
  done?: number;
  reopened: number[];
  assignee: number;
  source: 'logged' | 'estimate';
  status: SampleIssue['status'];
  slices: SampleSlice[];
  links: Draft[];
  key?: string;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const weekday = (d: number): number => ((Math.floor(d) % 7) + 7) % 7; // Monday = 0
const isWork = (d: number): boolean => weekday(d) < 5;
const ts = (day: number, minute: number): number => r3(day + minute / 1440);

function nextWork(d: number): number {
  let x = Math.floor(d);
  while (!isWork(x)) x += 1;
  return x;
}
function prevWork(d: number): number {
  let x = Math.floor(d);
  while (!isWork(x)) x -= 1;
  return x;
}

// Inverse of the normal distribution function (Acklam), so that a small area's effort is spread, not left to luck.
function invNorm(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q0 = Math.min(Math.max(p, 1e-6), 1 - 1e-6);
  if (q0 < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(q0));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (q0 > 1 - 0.02425) {
    const q = Math.sqrt(-2 * Math.log(1 - q0));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  const q = q0 - 0.5;
  const t = q * q;
  return ((((((a[0]! * t + a[1]!) * t + a[2]!) * t + a[3]!) * t + a[4]!) * t + a[5]!) * q) / (((((b[0]! * t + b[1]!) * t + b[2]!) * t + b[3]!) * t + b[4]!) * t + 1);
}

function fillSlots(text: string, r: Rng): string {
  let out = text.replace(/\{(\w+)\}/g, (_m, name: string) => {
    const pool = SLOTS[name];
    if (pool) return r.pick(pool);
    const range = NUMBER_SLOTS[name];
    if (range) return String(r.int(range[0], range[1]));
    return name;
  });
  out = out.replace(/\s+/g, ' ').trim();
  return out;
}

function uniqueTitle(raw: string, r: Rng, used: Set<string>): string {
  let t = fillSlots(raw, r);
  for (let i = 0; i < 12 && used.has(t.toLowerCase()); i += 1) t = fillSlots(raw, r);
  for (let i = 0; i < SUFFIXES.length && used.has(t.toLowerCase()); i += 1) t = `${fillSlots(raw, r)} ${SUFFIXES[i]}`;
  if (used.has(t.toLowerCase())) t = `${t} (second report)`;
  used.add(t.toLowerCase());
  return t;
}

function medianOf(values: number[]): number {
  if (!values.length) return 0;
  const s = values.slice().sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function hoursOf(d: Draft): number {
  let s = 0;
  for (const sl of d.slices) s += sl[2];
  return s / 3600;
}

interface SliceOpts {
  from: number;
  to: number;
  hours: number;
  person: number;
  helpers: [number, number][];
  logged: boolean;
  anyDay?: boolean;
  /** Share of the working days in the window that carry work (default: about one day per 2-5 hours). */
  dense?: number;
}

/** Splits `hours` of work over the working days between from and to. Logged work becomes worklogs; otherwise one block of time in progress per day. */
function makeSlices(r: Rng, o: SliceOpts): SampleSlice[] {
  const days: number[] = [];
  const from = Math.floor(o.from);
  const to = Math.max(Math.floor(o.to), from);
  for (let d = from; d <= to; d += 1) if (o.anyDay || isWork(d)) days.push(d);
  if (!days.length) days.push(o.anyDay ? from : nextWork(from));
  let want = o.dense !== undefined ? Math.max(1, Math.min(days.length, Math.round(days.length * o.dense), Math.ceil(o.hours / 0.75))) : Math.max(1, Math.min(days.length, Math.ceil(o.hours / r.int(2, 5))));
  // people log in lumps: every third or fourth day, not every day
  if (o.logged && days.length > 5) want = Math.max(1, Math.min(want, Math.ceil(days.length / r.int(3, 4))));
  const chosen: number[] = [];
  for (let i = 0; i < want; i += 1) chosen.push(days[Math.min(days.length - 1, Math.floor(((i + 0.5) / want) * days.length))]!);
  const unique = Array.from(new Set(chosen)).filter((d) => d <= LAST_WORKED + 1);
  if (!unique.length) unique.push(Math.min(days[0]!, LAST_WORKED));
  const weights = unique.map(() => 0.6 + r.next());
  const wsum = weights.reduce((a, b) => a + b, 0);
  const quarter = (h: number): number => Math.max(0.25, Math.round(h * 4) / 4);
  const slices: SampleSlice[] = [];
  let left = o.hours;
  unique.forEach((day, i) => {
    const last = i === unique.length - 1;
    let h = last ? left : quarter((o.hours * weights[i]!) / wsum);
    h = Math.max(0.25, Math.min(h, left > 0.25 ? left : 0.25));
    left -= h;
    const minute = 540 + 30 * r.int(0, 12);
    if (!o.logged) {
      slices.push([day, 540, Math.round(h * 4) * 900, o.person]);
      return;
    }
    const helper = o.helpers.length && r.chance(0.12) ? r.weighted(o.helpers, (x) => x[1])[0] : undefined;
    if (h >= 3 && r.chance(0.25)) {
      const first = quarter(h * r.int(4, 6) / 10);
      slices.push([day, minute, Math.round(first * 4) * 900, o.person]);
      slices.push([day, minute + Math.round(first * 60) + 60, Math.round(quarter(h - first) * 4) * 900, helper ?? o.person]);
    } else if (helper !== undefined && h >= 1) {
      const part = quarter(h * 0.3);
      slices.push([day, minute, Math.round(quarter(h - part) * 4) * 900, o.person]);
      slices.push([day, minute + 240, Math.round(part * 4) * 900, helper]);
    } else {
      slices.push([day, minute, Math.round(h * 4) * 900, o.person]);
    }
  });
  return slices.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function endOf(slices: SampleSlice[]): number {
  let best = -Infinity;
  for (const [day, minute, seconds] of slices) best = Math.max(best, ts(day, Math.min(1439, minute + seconds / 60)));
  return best;
}

interface World {
  rng: Rng;
  drafts: Draft[];
  epics: EpicDraft[];
  uid: number;
  used: Set<string>;
  byArea: Map<string, AreaProfile>;
}

function makeDraft(w: World, p: Partial<Draft> & Pick<Draft, 'kind' | 'type' | 'summary' | 'prefix' | 'areaIds' | 'components' | 'trueAreas' | 'created' | 'assignee'>): Draft {
  const d: Draft = {
    uid: (w.uid += 1),
    theme: undefined,
    labels: [],
    reopened: [],
    source: 'logged',
    status: 'done',
    slices: [],
    links: [],
    ...p,
  };
  w.drafts.push(d);
  return d;
}

function pickAssignee(r: Rng, profile: AreaProfile): number {
  return r.weighted(profile.people, (x) => x[1])[0];
}

function helpersFor(profile: AreaProfile, assignee: number): [number, number][] {
  const list: [number, number][] = profile.people.filter((x) => x[0] !== assignee && x[0] !== SRE).map((x) => [x[0], x[1]]);
  return list.length ? list : [[QA, 1]];
}

function secondArea(r: Rng, profile: AreaProfile): string | undefined {
  return r.chance(0.06) ? NEIGHBOUR[profile.id] : undefined;
}

function genFeatures(w: World, profile: AreaProfile): Draft[] {
  const r = w.rng.fork(`features/${profile.id}`);
  const n = Math.max(3, Math.round(profile.features * (0.95 + 0.1 * r.next())));
  const titles = r.shuffle(profile.featureTitles);
  // Effort quantiles are spread so that any stretch of the year sees both small and big features (golden-ratio sequence), not a lucky streak.
  const phase = r.next();
  const ranks = Array.from({ length: n }, (_v, i) => Math.min(n - 1, Math.floor((((i * 0.6180339887 + phase) % 1) + 1) % 1 * n)));
  const span = -3 - (Y0 + 14);
  const out: Draft[] = [];
  const profileEpics = profile.epics.map<EpicDraft>((summary) => ({ summary, areaId: profile.id, prefix: profile.prefix, labels: [], created: 0, features: [] }));
  for (let i = 0; i < n; i += 1) {
    const doneDay = prevWork(Y0 + 14 + Math.floor(((i + r.next()) / n) * span));
    const z = invNorm((ranks[i]! + 0.5 + (r.next() - 0.5) * 0.8) / n);
    let effort = BASE_FEATURE_HOURS * profile.featureMult * Math.exp(profile.featureSigma * z);
    effort = Math.min(140, Math.max(2.5, effort));
    const titleRaw = titles[i % titles.length]!;
    const m = /^(.*?)(?:@(\d+))?$/.exec(titleRaw)!;
    const summary = uniqueTitle(m[1]!, r, w.used);
    const assignee = pickAssignee(r, profile);
    const source = r.chance(PEOPLE[assignee]!.logs) ? 'logged' : 'estimate';
    // a developer gives a feature about 1.5-2.5 tracked hours a day, so features overlap and an area is busy every week
    const durWork = Math.max(1, Math.min(60, Math.round(effort / (1.5 + r.next()))));
    let startDay = doneDay;
    for (let k = 0; k < durWork; k += 1) startDay = prevWork(startDay - 1);
    startDay = Math.max(Y0, startDay);
    const created = Math.max(Y0, startDay - r.int(1, 25));
    const second = secondArea(r, profile);
    const d = makeDraft(w, {
      kind: 'feature',
      type: r.chance(0.18) ? 'Improvement' : 'Story',
      summary,
      prefix: profile.prefix,
      areaIds: second ? [profile.id, second] : [profile.id],
      components: second ? [profile.name, w.byArea.get(second)!.name] : [profile.name],
      trueAreas: second ? [profile.id, second] : [profile.id],
      created: ts(created, r.int(360, 520)),
      assignee,
      source,
    });
    const epicIndex = m[2] !== undefined ? Number(m[2]) : -1;
    if (epicIndex >= 0 && profileEpics[epicIndex]) {
      d.epic = profileEpics[epicIndex];
      d.epic!.features.push(d);
    }
    if (r.chance(0.18)) d.labels.push('customer-request');
    // Big features are split into sub-tasks; their hours roll into the feature.
    const subCount = effort > 30 && r.chance(0.12) ? r.int(2, 3) : 0;
    const parentShare = subCount ? 0.25 : 1;
    const helpers = helpersFor(profile, assignee);
    d.slices = makeSlices(r, { from: startDay, to: doneDay, hours: effort * parentShare, person: assignee, helpers, logged: source === 'logged', dense: 0.8 });
    d.done = endOf(d.slices);
    if (subCount) {
      const parts = r.shuffle(SUBTASK_PARTS).slice(0, subCount);
      parts.forEach((part, k) => {
        const who = r.chance(0.7) ? assignee : helpers[0]![0];
        const sd = makeDraft(w, {
          kind: 'feature',
          type: 'Sub-task',
          summary: `${summary}: ${part.toLowerCase()}`,
          prefix: profile.prefix,
          areaIds: d.areaIds.slice(),
          components: d.components.slice(),
          trueAreas: d.trueAreas.slice(),
          created: ts(Math.min(startDay + k, doneDay), r.int(420, 540)),
          assignee: who,
          source,
          parent: d,
        });
        sd.slices = makeSlices(r, {
          from: Math.max(startDay, Math.floor(sd.created)),
          to: doneDay,
          hours: (effort * 0.75) / subCount,
          person: who,
          helpers,
          logged: source === 'logged',
          dense: 0.8,
        });
        sd.done = endOf(sd.slices);
        d.done = Math.max(d.done ?? -Infinity, sd.done);
        out.push(sd);
      });
    }
    // A few features come back: QA finds a regression after release.
    if (r.chance(0.06) && d.done! + 9 < LAST_WORKED) {
      const rd = nextWork(Math.floor(d.done!) + r.int(2, 8));
      d.reopened.push(ts(rd, 600));
      const extra = makeSlices(r, { from: rd, to: rd + r.int(1, 4), hours: effort * r.int(15, 35) / 100, person: assignee, helpers, logged: source === 'logged' });
      d.slices.push(...extra);
      d.done = endOf(extra);
    }
    out.push(d);
  }
  profileEpics.forEach((e) => {
    if (!e.features.length) return;
    e.created = Math.min(...e.features.map((f) => f.created)) - 10;
    e.created = Math.max(Y0, ts(Math.floor(e.created), 500));
    const latest = Math.max(...e.features.map((f) => f.done ?? -1));
    e.done = latest < -20 ? ts(Math.floor(latest) + 1, 1000) : undefined;
    w.epics.push(e);
  });
  return out;
}

function densityAt(day: number, profile: AreaProfile, rework: ReworkSpec | undefined, themeBoost: boolean): number {
  const x = (day - Y0) / 364;
  let v = 1 + profile.bugTrend * x;
  // bugs follow releases: a fortnightly release, reports come in the days after it
  const sinceRelease = (((day - Y0) % 14) + 14) % 14;
  if (sinceRelease >= 1 && sinceRelease <= 4) v *= 1.35;
  if (rework && themeBoost) v *= day < rework.doneWeeksAgo * -7 + 3 ? rework.surge : 1;
  return v;
}

function genBugs(w: World, profile: AreaProfile, rework: ReworkSpec | undefined): Draft[] {
  const r = w.rng.fork(`bugs/${profile.id}`);
  const reworkDone = rework ? rework.doneWeeksAgo * -7 + 3 : 0;
  const maxDensity = (1 + Math.max(0, profile.bugTrend)) * 1.35 * (rework ? rework.surge : 1);
  const out: Draft[] = [];
  let guard = 0;
  while (out.length < Math.round(profile.bugs * (0.95 + 0.1 * r.next())) && guard < 20000) {
    guard += 1;
    const theme = r.weighted(profile.themes, (t) => t.weight);
    const targeted = !!rework && rework.themes.includes(theme.label);
    const day = r.int(Y0 + 7, -4);
    if (r.next() > densityAt(day, profile, rework, targeted) / maxDensity) continue;
    if (rework && targeted && day >= reworkDone && !r.chance(rework.effect)) continue;
    const created = isWork(day) || r.chance(0.12) ? day : nextWork(day);
    if (created > -4) continue;
    const raw = theme.bugs[out.filter((b) => b.theme === theme.label).length % theme.bugs.length]!;
    const summary = uniqueTitle(raw, r, w.used);
    const assignee = pickAssignee(r, profile);
    const source = r.chance(PEOPLE[assignee]!.logs) ? 'logged' : 'estimate';
    const effort = Math.min(70, Math.max(1, r.logn(profile.bugMedian, 0.7)));
    const start = nextWork(created + (r.chance(0.5) ? 0 : r.int(1, 3)));
    const dur = Math.max(1, Math.round((effort / 2.2) * (0.8 + 0.7 * r.next())));
    const second = secondArea(r, profile);
    const d = makeDraft(w, {
      kind: 'bug',
      type: 'Bug',
      summary,
      theme: theme.label,
      prefix: profile.prefix,
      areaIds: second ? [profile.id, second] : [profile.id],
      components: second ? [profile.name, w.byArea.get(second)!.name] : [profile.name],
      trueAreas: second ? [profile.id, second] : [profile.id],
      created: ts(created, r.int(360, 520)),
      assignee,
      source,
    });
    d.labels.push(theme.label);
    const open = start > -16 && r.chance(0.45);
    const endDay = open ? LAST_WORKED : Math.min(start + dur, LAST_WORKED);
    if (start > LAST_WORKED) {
      d.status = 'todo';
      d.source = 'estimate';
      out.push(d);
      continue;
    }
    const hours = open ? effort * r.int(30, 70) / 100 : effort;
    d.slices = makeSlices(r, { from: start, to: endDay, hours, person: assignee, helpers: helpersFor(profile, assignee), logged: source === 'logged', dense: 0.6 });
    if (open) {
      d.status = 'active';
    } else {
      d.done = endOf(d.slices);
      const reopenP = profile.reopenP * (targeted && day >= reworkDone ? (rework ? rework.effect : 1) : 1);
      if (r.chance(reopenP) && d.done + 4 < LAST_WORKED) {
        let last = d.done;
        const times = r.chance(0.18) ? 2 : 1;
        for (let k = 0; k < times && last + 4 < LAST_WORKED; k += 1) {
          const rd = nextWork(Math.floor(last) + r.int(2, 16));
          if (rd > LAST_WORKED - 1) break;
          d.reopened.push(ts(rd, 600));
          const extra = makeSlices(r, { from: rd, to: Math.min(LAST_WORKED, rd + r.int(1, 5)), hours: effort * r.int(30, 60) / 100, person: assignee, helpers: helpersFor(profile, assignee), logged: source === 'logged' });
          d.slices.push(...extra);
          last = endOf(extra);
        }
        d.done = last;
      }
    }
    out.push(d);
  }
  return out;
}

function genIncidents(w: World, profile: AreaProfile, bugsOfArea: Draft[]): Draft[] {
  const r = w.rng.fork(`incidents/${profile.id}`);
  const n = profile.incidents;
  const out: Draft[] = [];
  const titles = r.shuffle(profile.incidentTitles);
  for (let i = 0; i < n; i += 1) {
    const day = Y0 + 20 + Math.floor(((i + r.next()) / n) * (-8 - (Y0 + 20)));
    const summary = uniqueTitle(titles[i % titles.length]!, r, w.used);
    const effort = Math.min(48, Math.max(2.5, r.logn(profile.incidentMedian ?? 9, 0.55)));
    const assignee = r.chance(0.7) ? SRE : pickAssignee(r, profile);
    const noComponent = r.chance(0.4);
    const d = makeDraft(w, {
      kind: 'incident',
      type: 'Incident',
      summary,
      prefix: OPS_PREFIX,
      areaIds: noComponent ? [] : [profile.id],
      components: noComponent ? [] : [profile.name],
      trueAreas: [profile.id],
      created: ts(day, r.int(0, 1300)),
      assignee,
      source: r.chance(PEOPLE[assignee]!.logs) ? 'logged' : 'estimate',
    });
    d.labels.push('incident');
    if (r.chance(0.5)) d.labels.push('postmortem');
    const other = profile.people.find((p) => p[0] !== assignee && p[0] !== QA);
    d.slices = makeSlices(r, {
      from: Math.floor(d.created),
      to: Math.floor(d.created) + r.int(0, 2),
      hours: effort,
      person: assignee,
      helpers: other ? [[other[0], 1]] : [],
      logged: d.source === 'logged',
      anyDay: true,
    });
    d.done = endOf(d.slices);
    // follow-up bugs raised after the incident are linked to it
    const near = bugsOfArea.filter((b) => b.created >= d.created - 1 && b.created <= d.created + 25);
    const pool = near.length >= 1 ? near : bugsOfArea.slice().sort((a, b) => Math.abs(a.created - d.created) - Math.abs(b.created - d.created)).slice(0, 2);
    const count = noComponent ? Math.min(pool.length, r.int(1, 3)) : Math.min(pool.length, r.int(0, 2));
    r.shuffle(pool).slice(0, count).forEach((b) => {
      d.links.push(b);
      b.links.push(d);
    });
    out.push(d);
  }
  return out;
}

function genDebtAndOther(w: World, profile: AreaProfile): Draft[] {
  const r = w.rng.fork(`debt/${profile.id}`);
  const out: Draft[] = [];
  const titles = r.shuffle(profile.debtTitles);
  for (let i = 0; i < profile.debt; i += 1) {
    const created = nextWork(Y0 + 10 + Math.floor(((i + r.next()) / profile.debt) * 300));
    const assignee = pickAssignee(r, profile);
    const effort = Math.min(60, Math.max(4, r.logn(16, 0.5)));
    const d = makeDraft(w, {
      kind: 'debt',
      type: r.chance(0.5) ? 'Task' : 'Tech debt',
      summary: uniqueTitle(titles[i % titles.length]!, r, w.used),
      prefix: profile.prefix,
      areaIds: [profile.id],
      components: [profile.name],
      trueAreas: [profile.id],
      created: ts(created, r.int(360, 520)),
      assignee,
      source: r.chance(PEOPLE[assignee]!.logs) ? 'logged' : 'estimate',
    });
    d.labels.push(r.chance(0.7) ? 'tech-debt' : 'refactor');
    d.slices = makeSlices(r, { from: created + 1, to: Math.min(LAST_WORKED, created + r.int(8, 28)), hours: effort, person: assignee, helpers: helpersFor(profile, assignee), logged: d.source === 'logged' });
    d.done = endOf(d.slices);
    out.push(d);
  }
  return out;
}

/** A long-running ticket every team has: the support and release rota. It keeps every area busy every week. */
function genRota(w: World, profile: AreaProfile): Draft {
  const r = w.rng.fork(`rota/${profile.id}`);
  const assignee = pickAssignee(r, profile);
  const source = r.chance(PEOPLE[assignee]!.logs) ? 'logged' : 'estimate';
  const d = makeDraft(w, {
    kind: 'other',
    type: 'Task',
    summary: `Support rota and release duty: ${profile.name}`,
    prefix: profile.prefix,
    areaIds: [profile.id],
    components: [profile.name],
    trueAreas: [profile.id],
    created: ts(Y0, 480),
    assignee,
    source,
    status: 'active',
  });
  d.labels.push('rota');
  const helpers = helpersFor(profile, assignee);
  for (let wk = Y0; wk + 4 <= LAST_WORKED; wk += 7) {
    const hours = Math.max(1, Math.round(profile.rotaHours * (0.6 + 0.8 * r.next()) * 4) / 4);
    const who = r.chance(0.8) ? assignee : helpers[0]![0];
    if (source === 'logged') d.slices.push([wk + 2, 540 + 30 * r.int(0, 8), Math.round(hours * 4) * 900, who]);
    else for (let k = 0; k < 5; k += 1) d.slices.push([wk + k, 540, Math.round((hours / 5) * 4) * 900, who]);
  }
  return d;
}

function genOther(w: World): Draft[] {
  const r = w.rng.fork('other');
  const out: Draft[] = [];
  const titles = r.shuffle(OTHER_TASKS);
  for (let i = 0; i < 4; i += 1) {
    const profile = r.weighted(AREAS, (a) => a.features);
    const assignee = r.chance(0.5) ? SRE : pickAssignee(r, profile);
    const created = nextWork(Y0 + 5 + Math.floor(((i + r.next()) / 4) * 340));
    const toArea = r.chance(0.35);
    const d = makeDraft(w, {
      kind: 'other',
      type: 'Task',
      summary: uniqueTitle(titles[i % titles.length]!, r, w.used),
      prefix: profile.prefix,
      areaIds: toArea ? [profile.id] : [],
      components: toArea ? [profile.name] : [],
      trueAreas: toArea ? [profile.id] : [],
      created: ts(created, r.int(360, 520)),
      assignee,
      source: r.chance(PEOPLE[assignee]!.logs) ? 'logged' : 'estimate',
    });
    d.slices = makeSlices(r, { from: created, to: created + r.int(0, 6), hours: Math.min(16, Math.max(0.5, r.logn(3, 0.6))), person: assignee, helpers: [], logged: d.source === 'logged' });
    d.done = endOf(d.slices);
    out.push(d);
  }
  return out;
}

interface PlannedStory {
  title: string;
  clusterKey: string;
  costHours: number;
}

function genRework(w: World, spec: ReworkSpec, planned: PlannedStory[]): void {
  const r = w.rng.fork(`rework/${spec.areaId}`);
  const profile = w.byArea.get(spec.areaId)!;
  const doneDay = spec.doneWeeksAgo * -7 + 3;
  const createdDay = doneDay - spec.buildWeeks * 7;
  const epic: EpicDraft = { summary: spec.epic, areaId: spec.areaId, prefix: profile.prefix, labels: ['tech-debt', 'rework'], created: ts(createdDay, 500), done: ts(doneDay, 900), features: [], rework: true };
  w.epics.push(epic);
  const slot = (doneDay - 1 - createdDay) / planned.length;
  planned.forEach((s, i) => {
    const assignee = pickAssignee(r, profile);
    const from = nextWork(createdDay + 1 + Math.floor(i * slot));
    const to = prevWork(Math.min(doneDay - 1, createdDay + Math.floor((i + 1) * slot)));
    const effort = s.costHours * (1.4 + r.next() * 0.9);
    const theme = s.clusterKey.replace(/^(label|token|component):/, '');
    const d = makeDraft(w, {
      kind: 'debt',
      type: 'Story',
      summary: s.title,
      theme,
      prefix: profile.prefix,
      areaIds: [profile.id],
      components: [profile.name],
      trueAreas: [profile.id],
      created: ts(createdDay, 560 + i),
      assignee,
      source: 'logged',
      epic,
    });
    d.labels.push('tech-debt');
    d.slices = makeSlices(r, { from, to: Math.max(from, to), hours: effort, person: assignee, helpers: helpersFor(profile, assignee), logged: true, dense: 0.7 });
    d.done = endOf(d.slices);
    epic.features.push(d);
  });
}

function monday(day: number): number {
  return Math.floor(day) - weekday(day);
}

const ANCHOR = new Date(Date.UTC(2026, 11, 7)).toISOString(); // any Monday works: the engine only sees relative dates
const DAY_MS = 86_400_000;

interface Assembled {
  file: SampleFile;
  drafts: Draft[];
}

function assemble(seed: string, plans: Map<string, PlannedStory[]>): Assembled {
  const rng = makeRng(seed);
  const w: World = { rng, drafts: [], epics: [], uid: 0, used: new Set(), byArea: new Map(AREAS.map((a) => [a.id, a])) };
  const reworkOf = new Map(REWORKS.map((x) => [x.areaId, x]));

  const bugsByArea = new Map<string, Draft[]>();
  for (const profile of AREAS) {
    const rework = reworkOf.get(profile.id);
    genFeatures(w, profile);
    bugsByArea.set(profile.id, genBugs(w, profile, rework));
  }
  for (const profile of AREAS) {
    genIncidents(w, profile, bugsByArea.get(profile.id)!);
    genDebtAndOther(w, profile);
  }
  for (const profile of AREAS) genRota(w, profile);
  genOther(w);
  for (const spec of REWORKS) {
    const planned = plans.get(spec.areaId);
    if (planned) genRework(w, spec, planned);
  }

  // A short backlog nobody has started: new issues of the last two weeks.
  const rb = rng.fork('backlog');
  for (let i = 0; i < 4; i += 1) {
    const profile = rb.weighted(AREAS, (a) => a.bugs);
    const theme = rb.weighted(profile.themes, (t) => t.weight);
    const day = -rb.int(2, 12);
    const bug = rb.chance(0.65);
    const raw = bug ? rb.pick(theme.bugs) : rb.pick(profile.featureTitles).replace(/@\d+$/, '');
    const a = pickAssignee(rb, profile);
    const d = makeDraft(w, {
      kind: bug ? 'bug' : 'feature',
      type: bug ? 'Bug' : 'Story',
      summary: uniqueTitle(raw, rb, w.used),
      theme: bug ? theme.label : undefined,
      prefix: profile.prefix,
      areaIds: [profile.id],
      components: [profile.name],
      trueAreas: [profile.id],
      created: ts(isWork(day) ? day : prevWork(day), rb.int(360, 520)),
      assignee: a,
      source: 'estimate',
      status: 'todo',
    });
    if (bug) d.labels.push(theme.label);
  }

  // Keys: numbered in creation order within each project, epics included.
  type Numbered = { created: number; set: (key: string) => void; prefix: string };
  const numbered: Numbered[] = [];
  for (const d of w.drafts) numbered.push({ created: d.created, prefix: d.prefix, set: (k) => (d.key = k) });
  for (const e of w.epics) numbered.push({ created: e.created, prefix: e.prefix, set: (k) => (e.key = k) });
  numbered.sort((a, b) => a.created - b.created);
  const kr = rng.fork('keys');
  const counters = new Map<string, number>(AREAS.map((a) => [a.prefix, a.startNo]));
  counters.set(OPS_PREFIX, OPS_START);
  for (const n of numbered) {
    const next = (counters.get(n.prefix) ?? 1) + 1 + (n.prefix === OPS_PREFIX ? kr.int(0, 2) : kr.int(0, 1));
    counters.set(n.prefix, next);
    n.set(`${n.prefix}-${next}`);
  }

  // Issues in the order they were created; ids are stable numbers.
  const ordered = w.drafts.slice().sort((a, b) => a.created - b.created || a.uid - b.uid);
  const idOf = new Map<Draft, string>(ordered.map((d, i) => [d, String(10000 + i)]));
  const issues: SampleIssue[] = ordered.map((d) => {
    const issue: SampleIssue = {
      id: idOf.get(d)!,
      key: d.key!,
      summary: d.summary,
      kind: d.kind,
      type: d.type,
      status: d.status,
      areas: d.areaIds,
      components: d.components,
      labels: d.labels,
      created: d.created,
      reopened: d.reopened,
      source: d.source,
      slices: d.slices,
      links: d.links.map((l) => l.key!),
      assignee: d.assignee,
    };
    if (d.epic) issue.epic = d.epic.key!;
    if (d.parent) issue.parent = d.parent.key!;
    if (d.status === 'done' && d.done !== undefined) issue.done = d.done;
    return issue;
  });
  const epics: SampleEpic[] = w.epics
    .slice()
    .sort((a, b) => a.created - b.created)
    .map((e) => {
      const epic: SampleEpic = { key: e.key!, summary: e.summary, areaId: e.areaId, labels: e.labels, createdDay: e.created };
      if (e.done !== undefined) epic.doneDay = e.done;
      return epic;
    });

  const dr = rng.fork('debt-notes');
  const debtNotes: SampleDebtNote[] = DEBT_NOTES.map((n, i) => {
    const related = issues.filter((x) => x.areas.includes(n.areaId) && x.kind === 'bug' && x.status === 'done' && x.created > -n.weeksAgo * 7 - 30 && x.created < -n.weeksAgo * 7 + 2);
    const issueKey = i % 2 === 0 && related.length ? dr.pick(related).key : undefined;
    return { id: `sample-note-${i + 1}`, areaId: n.areaId, issueKey, hours: n.hours, note: n.note, author: n.author, day: prevWork(-n.weeksAgo * 7 + 1) };
  });

  const file: SampleFile = {
    format: 1,
    seed,
    product: { name: 'Quayside', tagline: 'Storefronts for independent retailers', projectKey: 'TIDE', cloudHost: 'quayside.example.com' },
    people: PEOPLE.map((p) => ({ id: p.id, name: p.name, role: p.role, team: p.team })),
    areas: AREAS.map<SampleArea>((a) => ({ id: a.id, name: a.name, component: a.name, prefix: a.prefix })),
    epics,
    issues,
    cases: [],
    debtNotes,
  };
  return { file, drafts: w.drafts };
}

/** What Undertow itself would have proposed on the day the case was made, and the weeks it froze as its baseline. */
function planOn(file: SampleFile, spec: ReworkSpec): { plan: CasePlan; baseline: [number, number, number][]; createdDay: number } {
  const createdDay = spec.doneWeeksAgo * -7 + 3 - spec.buildWeeks * 7;
  const created = new Date(Date.parse(ANCHOR) + createdDay * DAY_MS + 9 * 3_600_000).toISOString();
  const facts = buildFacts(file, ANCHOR);
  const settings = sampleSettings();
  const map = computeMap(facts, settings, 'last-90d', created);
  const plan = planCase(map, facts, spec.areaId, settings, { afterWindowWeeks: spec.afterWindowWeeks });
  const first = monday(createdDay) - 13 * 7;
  const iso = (d: number): string => new Date(Date.parse(ANCHOR) + d * DAY_MS).toISOString().slice(0, 10);
  const wide = computeMap(facts, settings, `custom:${iso(first)}_${iso(monday(createdDay) - 1)}` as PeriodKey, created);
  const area = wide.areas.find((a) => a.area.id === spec.areaId);
  const baseline = (area?.weekly ?? []).map((wk) => [Math.round((Date.parse(`${wk.weekStart}T00:00:00.000Z`) - Date.parse(ANCHOR)) / DAY_MS), wk.leak, wk.all] as [number, number, number]);
  return { plan, baseline, createdDay };
}

export function generate(seed: string = DEFAULT_SEED): SampleFile {
  // Pass 1 finds out what the engine would propose for each case, pass 2 builds the rework issues named after that proposal.
  const first = assemble(seed, new Map());
  const plans = new Map<string, PlannedStory[]>();
  for (const spec of REWORKS) {
    const p = planOn(first.file, spec).plan;
    plans.set(spec.areaId, p.stories.map((s) => ({ title: s.title, clusterKey: s.clusterKey, costHours: s.costHours })));
  }
  const { file } = assemble(seed, plans);
  file.cases = REWORKS.map((spec, ci) => {
    const { plan, baseline, createdDay } = planOn(file, spec);
    const planned = plans.get(spec.areaId)!;
    if (plan.stories.map((s) => s.title).join('|') !== planned.map((s) => s.title).join('|')) throw new Error(`the plan for ${spec.areaId} changed between passes`);
    const epic = file.epics.find((e) => e.summary === spec.epic)!;
    return {
      caseId: `sample-case-${ci + 1}`,
      areaId: spec.areaId,
      createdDay,
      createdBy: spec.areaId === 'checkout' ? 2 : 4,
      epicKey: epic.key,
      storyKeys: file.issues.filter((i) => i.epic === epic.key).map((i) => i.key),
      plan,
      baseline,
      pageTitle: spec.pageTitle,
    };
  });
  return file;
}

/** One line per issue and per slice list, so the file stays small and diffs stay readable. */
export function serialize(file: SampleFile): string {
  const rows = <T>(items: T[]): string => (items.length ? `[\n${items.map((i) => `    ${JSON.stringify(i)}`).join(',\n')}\n  ]` : '[]');
  return [
    '{',
    `  "format": ${file.format},`,
    `  "seed": ${JSON.stringify(file.seed)},`,
    `  "product": ${JSON.stringify(file.product)},`,
    `  "people": ${rows(file.people)},`,
    `  "areas": ${rows(file.areas)},`,
    `  "epics": ${rows(file.epics)},`,
    `  "issues": ${rows(file.issues)},`,
    `  "cases": ${rows(file.cases)},`,
    `  "debtNotes": ${rows(file.debtNotes)}`,
    '}',
    '',
  ].join('\n');
}

const here = dirname(fileURLToPath(import.meta.url));
export const OUT_PATH = resolve(here, '../src/sample/tidepool.json');

function main(): void {
  const seed = process.env.SAMPLE_SEED || DEFAULT_SEED;
  const text = serialize(generate(seed));
  if (process.argv.includes('--check')) {
    const current = existsSync(OUT_PATH) ? readFileSync(OUT_PATH, 'utf8') : '';
    if (current !== text) {
      console.error('tidepool.json differs from what the generator produces. Run `npm run sample`.');
      process.exit(1);
    }
    console.log(`tidepool.json is up to date (${text.length} bytes, seed ${seed}).`);
    return;
  }
  writeFileSync(OUT_PATH, text);
  console.log(`wrote ${OUT_PATH} (${text.length} bytes, seed ${seed})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
