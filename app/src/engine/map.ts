// The map (PLAN engine 2–7): per area, unplanned hours (bugs, incidents, reopened work), feature tax, leak, debt work
// already invested, all hours, weekly series. Every number is a Measure whose receipts sum to it.
import type { Area, AreaResult, DatasetId, FeatureTax, IssueFact, MapResult, PeriodKey, Settings, WeeklyPoint } from './types';
import { NO_AREA, resolveAreas, type ItemAreas, type Resolved } from './attribution';
import { MAX_STRETCH_WORKING_DAYS } from './estimate';
import { addWeekly, cappedIn, hoursIn, type Item } from './items';
import { periodBounds } from './period';
import { apportion, sourceFromHours, sourceOf, tenthsOf, toMeasure, type Row, type RowInput } from './receipts';
import {
  WEEK,
  breakMode,
  canonicalJson,
  cmp,
  fmtDate,
  fmtHours,
  fmtPct,
  fraction,
  hash32,
  hashHex,
  median,
  mondayOf,
  mulberry32,
  round,
  round1,
  toDateOnly,
  weightPhrase,
} from './util';

export const ENGINE_VERSION = 1;
export const MIN_FEATURES = 5;
export const BOOTSTRAP_RESAMPLES = 400;
export const POINTS_COVERAGE = 0.6;

export interface MapOptions {
  dataset?: DatasetId;
  syncVersion?: number;
  /** Notes from the caller (e.g. the 5,000-issue cap), shown before the engine's own. */
  notes?: string[];
}

/** Hours of a feature that count as its effort: all its hours, except work after its first reopen (that is counted as reopened). */
export function featureEffort(item: Item): { h: number; logged: number } {
  const until = item.firstReopen !== undefined && breakMode() !== 'reopen' ? item.firstReopen : Number.POSITIVE_INFINITY;
  return hoursIn(item, Number.NEGATIVE_INFINITY, until);
}

interface Acc {
  area: Area;
  bugs: RowInput[];
  incidents: RowInput[];
  reopened: RowInput[];
  invested: RowInput[];
  all: number;
  allLogged: number;
  issues: Set<Item>;
  done: { item: Item; weight: number }[];
  wkUnplanned: number[];
  wkAll: number[];
  wkExcess: number[];
  wkFeatures: number[];
}

function otherNames(ia: ItemAreas, areaId: string, names: Map<string, Area>): string[] {
  return ia.areas.filter((a) => a.areaId !== areaId).map((a) => names.get(a.areaId)?.name ?? NO_AREA.name);
}

const CAPPED_NOTE = `capped at ${MAX_STRETCH_WORKING_DAYS} working days in progress`;

function sourceNote(h: number, logged: number, capped = false): string | undefined {
  if (h <= 0 || h - logged <= 1e-9) return undefined;
  const base = logged <= 1e-9 ? 'estimated from time in progress' : `${fmtPct(logged / h)} from worklogs, the rest estimated from time in progress`;
  return capped ? `${base}; ${CAPPED_NOTE}` : base;
}

function issueReason(item: Item, ia: ItemAreas, areaId: string, names: Map<string, Area>, w: number, h: number, logged: number, what: string, capped: boolean): string {
  const others = otherNames(ia, areaId, names);
  const parts = [`${item.typeName}: ${weightPhrase(w, h)} ${what}${others.length ? ` (also in ${others.join(', ')})` : ''}`];
  if (item.subtaskKeys.length) parts.push(`includes ${item.subtaskKeys.length} sub-task${item.subtaskKeys.length > 1 ? 's' : ''}`);
  if (item.reopenCount && (item.kind === 'bug' || item.kind === 'incident')) parts.push(item.reopenCount === 1 ? 'reopened once' : `reopened ${item.reopenCount} times`);
  if (ia.inheritedFrom?.length) parts.push(`no area of its own, linked to ${ia.inheritedFrom.join(', ')}`);
  if (ia.matchedBy) parts.push(`area matched from "${ia.matchedBy}"`);
  const src = sourceNote(h, logged, capped);
  if (src) parts.push(src);
  return parts.join('; ');
}

function bootstrapRange(a: readonly number[], b: readonly number[], seed: number): { low: number; high: number } {
  const rnd = mulberry32(seed);
  const boots: number[] = [];
  const ra = new Array<number>(a.length);
  const rb = new Array<number>(b.length);
  for (let i = 0; i < BOOTSTRAP_RESAMPLES; i++) {
    for (let j = 0; j < a.length; j++) ra[j] = a[Math.floor(rnd() * a.length)] ?? 0;
    for (let j = 0; j < b.length; j++) rb[j] = b[Math.floor(rnd() * b.length)] ?? 0;
    const mb = median(rb);
    boots.push(mb > 0 ? median(ra) / mb : Number.POSITIVE_INFINITY);
  }
  boots.sort((x, y) => x - y);
  return { low: boots[Math.floor(0.1 * BOOTSTRAP_RESAMPLES)] ?? 0, high: boots[Math.floor(0.9 * BOOTSTRAP_RESAMPLES)] ?? 0 };
}

interface DoneFeature {
  item: Item;
  effort: number;
  logged: number;
  /** effort, or effort per point */
  value: number;
  units: number;
}

export function computeMap(facts: readonly IssueFact[], settings: Settings, periodKey: PeriodKey, now: string, opts: MapOptions = {}): MapResult {
  const P = periodBounds(periodKey, now);
  const r = resolveAreas(facts, settings);
  return computeMapResolved(r, settings, P.key, now, opts.dataset ?? facts[0]?.dataset ?? 'site', opts);
}

export function computeMapResolved(r: Resolved, settings: Settings, periodKey: PeriodKey, now: string, dataset: DatasetId, opts: MapOptions = {}): MapResult {
  const P = periodBounds(periodKey, now);
  const brk = breakMode();
  const week0 = mondayOf(P.fromMs);
  const nWeeks = Math.ceil((P.toMs - week0) / WEEK);
  const names = new Map<string, Area>(r.areas);
  names.set(NO_AREA.id, NO_AREA);
  const weekIndex = (t: number): number => Math.floor((t - week0) / WEEK);

  const accs = new Map<string, Acc>();
  const accOf = (id: string): Acc => {
    let a = accs.get(id);
    if (!a) {
      a = {
        area: names.get(id) ?? NO_AREA,
        bugs: [],
        incidents: [],
        reopened: [],
        invested: [],
        all: 0,
        allLogged: 0,
        issues: new Set(),
        done: [],
        wkUnplanned: new Array<number>(nWeeks).fill(0),
        wkAll: new Array<number>(nWeeks).fill(0),
        wkExcess: new Array<number>(nWeeks).fill(0),
        wkFeatures: new Array<number>(nWeeks).fill(0),
      };
      accs.set(id, a);
    }
    return a;
  };

  const counted = new Set<Item>();
  let estimatedIssues = 0;
  for (const item of r.items) {
    const ia = r.byItem.get(item);
    if (!ia) continue;
    const hP = hoursIn(item, P.fromMs, P.toMs);
    const doneInP = item.kind === 'feature' && item.doneAt !== undefined && item.doneAt >= P.fromMs && item.doneAt < P.toMs;
    if (hP.h > 0 || doneInP) counted.add(item);
    if (hP.h > 0 && hP.h - hP.logged > 1e-9) estimatedIssues++;
    const lf = hP.h > 0 ? hP.logged / hP.h : item.hoursSource === 'logged' ? 1 : 0;
    const capP = cappedIn(item, P.fromMs, P.toMs);
    for (const { areaId, weight: w } of ia.areas) {
      const acc = accOf(areaId);
      if (hP.h > 0) {
        acc.all += w * hP.h;
        acc.allLogged += w * hP.logged;
        acc.issues.add(item);
        addWeekly(item, P.fromMs, P.toMs, week0, nWeeks, w, acc.wkAll);
      }
      const row = (bucket: RowInput[], h: number, logged: number, what: string): void => {
        bucket.push({ item, weight: w, hours: h, loggedFraction: h > 0 ? logged / h : lf, exact: w * h, reason: issueReason(item, ia, areaId, names, w, h, logged, what, capP) });
      };
      if ((item.kind === 'bug' || item.kind === 'incident') && hP.h > 0) {
        row(item.kind === 'bug' ? acc.bugs : acc.incidents, hP.h, hP.logged, 'in the period');
        addWeekly(item, P.fromMs, P.toMs, week0, nWeeks, w, acc.wkUnplanned);
      } else if (item.kind === 'debt' && hP.h > 0) {
        row(acc.invested, hP.h, hP.logged, 'of debt work in the period');
      }
      // reopened work of every other kind (debt work is an investment, never a leak); the canary double-counts bugs here
      const reopenKinds = brk === 'reopen' ? item.kind !== 'debt' : item.kind === 'feature' || item.kind === 'other';
      if (reopenKinds && item.firstReopen !== undefined) {
        const from = Math.max(P.fromMs, item.firstReopen);
        const rh = hoursIn(item, from, P.toMs);
        if (rh.h > 0) {
          const others = otherNames(ia, areaId, names);
          const src = sourceNote(rh.h, rh.logged, cappedIn(item, from, P.toMs));
          acc.reopened.push({
            item,
            weight: w,
            hours: rh.h,
            loggedFraction: rh.logged / rh.h,
            exact: w * rh.h,
            reason:
              `${item.typeName} reopened on ${fmtDate(item.firstReopen)}: ${weightPhrase(w, rh.h)} after the reopen` +
              `${others.length ? ` (also in ${others.join(', ')})` : ''}${src ? `; ${src}` : ''}`,
          });
          addWeekly(item, from, P.toMs, week0, nWeeks, w, acc.wkUnplanned);
        }
      }
      if (doneInP && item.doneAt !== undefined) {
        acc.done.push({ item, weight: w });
        acc.issues.add(item);
        const wi = weekIndex(item.doneAt);
        if (wi >= 0 && wi < nWeeks) acc.wkFeatures[wi] = (acc.wkFeatures[wi] ?? 0) + 1;
      }
    }
  }

  // ---- feature tax: finished features of the period, effort over their whole life ----
  const doneAll = new Map<Item, DoneFeature>();
  for (const acc of accs.values()) {
    for (const { item } of acc.done) {
      if (doneAll.has(item)) continue;
      const e = featureEffort(item);
      if (e.h <= 0) continue; // no recorded time: nothing to compare
      doneAll.set(item, { item, effort: e.h, logged: e.logged, value: e.h, units: 1 });
    }
  }
  const withPoints = [...doneAll.values()].filter((d) => d.item.points !== undefined).length;
  const pointsCoverage = doneAll.size > 0 ? withPoints / doneAll.size : 0;
  const perPoint = doneAll.size > 0 && pointsCoverage >= POINTS_COVERAGE;
  if (perPoint) {
    for (const [it, d] of doneAll) {
      if (it.points === undefined) doneAll.delete(it);
      else {
        d.units = it.points;
        d.value = d.effort / it.points;
      }
    }
  }

  const unit = (h: number): string => (perPoint ? `${fmtHours(h)} per point` : fmtHours(h));
  const featureTax = (acc: Acc): { tax: FeatureTax; rows: Row[] } => {
    const inArea = acc.done
      .map(({ item, weight }) => ({ d: doneAll.get(item), weight }))
      .filter((x): x is { d: DoneFeature; weight: number } => !!x.d);
    const ids = new Set(inArea.map((x) => x.d.item));
    const rest = [...doneAll.values()].filter((d) => !ids.has(d.item));
    const n = inArea.length;
    const a = inArea.map((x) => x.d.value);
    const b = rest.map((d) => d.value);
    const ma = median(a);
    const mr = median(b);
    const ia = (it: Item): ItemAreas | undefined => r.byItem.get(it);
    const baseReason = (d: DoneFeature, w: number): string => {
      const others = (() => {
        const x = ia(d.item);
        return x ? otherNames(x, acc.area.id, names) : [];
      })();
      const took = perPoint ? `${unit(d.value)} over ${d.units} point${d.units === 1 ? '' : 's'}` : `took ${fmtHours(d.effort)}`;
      const share = w < 0.9999 ? ` (${fraction(w)} counted here, also in ${others.join(', ')})` : '';
      const capped = cappedIn(d.item, Number.NEGATIVE_INFINITY, d.item.firstReopen ?? Number.POSITIVE_INFINITY) ? ` (${CAPPED_NOTE})` : '';
      return `${d.item.typeName} finished ${fmtDate(d.item.doneAt ?? 0)}: ${took}${capped}${share}`;
    };
    const zeroRows = (why: string): Row[] =>
      apportion(
        inArea.map(({ d, weight }) => ({
          item: d.item,
          weight,
          hours: d.effort,
          loggedFraction: d.effort > 0 ? d.logged / d.effort : 0,
          exact: 0,
          reason: `${baseReason(d, weight)}. ${why}`,
        })),
      );
    const medians = n > 0 && rest.length > 0 ? { medianHours: round1(ma), medianHoursRest: round1(mr) } : {};
    if (n < MIN_FEATURES || !rest.length || mr <= 0) {
      const why = n < MIN_FEATURES ? `Not counted: ${n} finished feature${n === 1 ? '' : 's'} here, at least ${MIN_FEATURES} are needed` : 'Not counted: no finished features elsewhere to compare with';
      const rows = zeroRows(why);
      return { tax: { status: 'too_few', n, perPoint, ...medians, excess: toMeasure(rows) }, rows };
    }
    const seed = hash32(`${dataset}|${acc.area.id}|${periodKey}`);
    const range = bootstrapRange(a, b, seed);
    const multiplier = round1(ma / mr);
    const low = round1(range.low);
    const high = Number.isFinite(range.high) ? round1(range.high) : round1(ma / mr);
    const clear = low > 1.0 && ma > mr;
    if (!clear) {
      const rows = zeroRows(`Not counted: features here take ${multiplier}× the rest, likely ${low}–${high}×, a range that includes 1.0 or less`);
      return { tax: { status: 'unclear', n, multiplier, low, high, perPoint, ...medians, excess: toMeasure(rows) }, rows };
    }
    // excess = sum over the area's features of weight × units × (median here − median elsewhere),
    // shared out in proportion to how far each feature ran over the typical feature elsewhere
    const delta = ma - mr;
    let excess = 0;
    let over = 0;
    for (const { d, weight } of inArea) {
      excess += weight * d.units * delta;
      over += weight * d.units * Math.max(0, d.value - mr);
    }
    const rows = apportion(
      inArea.map(({ d, weight }) => {
        const part = over > 0 ? (weight * d.units * Math.max(0, d.value - mr)) / over : 0;
        const exact = excess * part;
        return {
          item: d.item,
          weight,
          hours: d.effort,
          loggedFraction: d.effort > 0 ? d.logged / d.effort : 0,
          exact,
          reason: `${baseReason(d, weight)}; a typical feature elsewhere takes ${unit(mr)}${exact > 0 ? `, so ${fmtHours(exact)} of the area's feature tax` : ', no share of the feature tax'}`,
        };
      }),
    );
    for (const row of rows) {
      const wi = weekIndex(row.item.doneAt ?? 0);
      if (wi >= 0 && wi < nWeeks) acc.wkExcess[wi] = (acc.wkExcess[wi] ?? 0) + row.exact;
    }
    return { tax: { status: 'clear', n, multiplier, low, high, perPoint, ...medians, excess: toMeasure(rows) }, rows };
  };

  // ---- assemble ----
  const results: { res: AreaResult; leakTenths: number; leakRows: Row[] }[] = [];
  let allTenths = 0;
  for (const id of [...accs.keys()].sort(cmp)) {
    const acc = accs.get(id);
    if (!acc) continue;
    if (acc.all <= 0 && !acc.done.length) continue;
    const bugs = apportion(acc.bugs);
    const incidents = apportion(acc.incidents);
    const reopened = apportion(acc.reopened);
    const total = [...bugs, ...incidents, ...reopened];
    const { tax, rows: taxRows } = featureTax(acc);
    const leakRows = tax.status === 'clear' ? [...total, ...taxRows] : total;
    // an empty number of this area takes the source of the area's hours
    const areaSource = sourceFromHours(acc.all, acc.allLogged);
    const leak = toMeasure(leakRows, areaSource);
    const allHours = round1(acc.all);
    allTenths += Math.round(allHours * 10);
    const weekly: WeeklyPoint[] = [];
    for (let i = 0; i < nWeeks; i++) {
      const u = acc.wkUnplanned[i] ?? 0;
      weekly.push({
        weekStart: toDateOnly(week0 + i * WEEK),
        leak: round1(u + (acc.wkExcess[i] ?? 0)),
        unplanned: round1(u),
        all: round1(acc.wkAll[i] ?? 0),
        featuresDone: acc.wkFeatures[i] ?? 0,
      });
    }
    const res: AreaResult = {
      area: acc.area,
      leak,
      unplanned: {
        bugs: toMeasure(bugs, areaSource),
        incidents: toMeasure(incidents, areaSource),
        reopened: toMeasure(reopened, areaSource),
        total: toMeasure(total, areaSource),
      },
      featureTax: tax,
      invested: toMeasure(apportion(acc.invested), areaSource),
      allHours,
      leakShare: allHours > 0 ? round(leak.hours / allHours, 3) : 0,
      issueCount: acc.issues.size,
      weekly,
    };
    if (settings.hourlyRate && settings.hourlyRate > 0) res.money = Math.round(leak.hours * settings.hourlyRate);
    results.push({ res, leakTenths: tenthsOf(leakRows), leakRows });
  }
  results.sort((x, y) => {
    const nx = x.res.area.id === NO_AREA.id ? 1 : 0;
    const ny = y.res.area.id === NO_AREA.id ? 1 : 0;
    return nx - ny || y.leakTenths - x.leakTenths || y.res.allHours - x.res.allHours || cmp(x.res.area.id, y.res.area.id);
  });

  const allLeakRows = results.flatMap((x) => x.leakRows);
  const notes = [...(opts.notes ?? [])];
  notes.push(`${r.choice.reason}.`);
  if (estimatedIssues > 0) {
    notes.push(
      `Hours of ${estimatedIssues} issue${estimatedIssues === 1 ? '' : 's'} with no worklogs are estimated from time in progress: Mon–Fri, 8 h a day, split between an assignee's parallel issues.`,
    );
  }
  const none = results.find((x) => x.res.area.id === NO_AREA.id);
  if (none) {
    notes.push(`${none.res.issueCount} issue${none.res.issueCount === 1 ? ' has' : 's have'} no area (${fmtHours(none.res.allHours)} of work): give them a ${r.choice.source === 'epic' ? 'parent epic' : r.choice.source} to place them on the map.`);
  }
  if (perPoint) notes.push(`Feature tax compares hours per story point: ${fmtPct(pointsCoverage)} of finished features have points.`);

  const configHash = hashHex(
    canonicalJson({
      v: ENGINE_VERSION,
      areaSource: settings.areaSource,
      chosen: r.choice.source,
      labelPrefix: settings.labelPrefix ?? null,
      areaLabels: [...(settings.areaLabels ?? [])].sort(cmp),
      kindMap: settings.kindMap,
      hourlyRate: settings.hourlyRate ?? null,
    }),
  );

  return {
    dataset,
    period: { key: P.key, from: P.from, to: P.to, label: P.label },
    computedAt: now,
    syncVersion: opts.syncVersion ?? 0,
    configHash,
    areas: results.map((x) => x.res),
    totals: {
      leak: results.reduce((s, x) => s + x.leakTenths, 0) / 10,
      allHours: allTenths / 10,
      // the source of the headline number; a map that leaks nothing takes the source of all its hours
      hoursSource: sourceOf(
        allLeakRows.filter((x) => x.exact > 0),
        sourceFromHours(
          [...accs.values()].reduce((s, a) => s + a.all, 0),
          [...accs.values()].reduce((s, a) => s + a.allLogged, 0),
        ),
      ).hoursSource,
      issues: counted.size,
    },
    notes,
  };
}
