// computeMap on small hand-built datasets. Each expected number is worked out by hand in the comment next to it.
import { afterEach, describe, expect, it } from 'vitest';
import { computeMap } from '../map';
import { estimateSlices } from '../estimate';
import { chooseAreaSource, withAreas } from '../attribution';
import { periodRange } from '../period';
import { EngineError } from '../util';
import type { AreaResult, MapResult, Measure } from '../types';
import { NOW, OCT, balanced, fact, settings, st, wl } from './testkit';

const area = (m: MapResult, id: string): AreaResult => {
  const a = m.areas.find((x) => x.area.id === id);
  if (!a) throw new Error(`no area ${id}`);
  return a;
};

function measures(a: AreaResult): Measure[] {
  return [a.leak, a.unplanned.bugs, a.unplanned.incidents, a.unplanned.reopened, a.unplanned.total, a.featureTax.excess, a.invested];
}

// October 2026. Payments and Checkout as components.
function octoberFacts() {
  return [
    // 3 h + 2 h in October, 4 h in September (outside)
    fact('PAY-1', 'bug', { components: ['Payments'], slices: [wl('2026-10-05T09:00:00Z', 3), wl('2026-10-06T09:00:00Z', 2), wl('2026-09-20T09:00:00Z', 4)] }),
    // in two areas: half of 14 h each
    fact('PAY-2', 'bug', { components: ['Payments', 'Checkout'], slices: [wl('2026-10-07T09:00:00Z', 14)] }),
    // a reopened bug is counted once, as a bug
    fact('PAY-3', 'bug', { components: ['Payments'], reopenedAt: ['2026-10-12T00:00:00Z'], slices: [wl('2026-10-08T09:00:00Z', 2), wl('2026-10-13T09:00:00Z', 3)] }),
    // a story reopened on 14 Oct: 4 h after the reopen are reopened work; 10 h before are its effort
    fact('PAY-4', 'feature', {
      components: ['Payments'],
      reopenedAt: ['2026-10-14T00:00:00Z'],
      doneAt: '2026-10-20T12:00:00Z',
      slices: [wl('2026-10-05T09:00:00Z', 10), wl('2026-10-15T09:00:00Z', 4)],
    }),
    // a worklog from 30 Sep 22:00 for 4 h crosses into October: 2 h count
    fact('PAY-5', 'bug', { components: ['Payments'], slices: [wl('2026-09-30T22:00:00Z', 4)] }),
    // a bug with a sub-task: 1 h + the sub-task's 4 h roll into PAY-6
    fact('PAY-6', 'bug', { components: ['Payments'], slices: [wl('2026-10-09T09:00:00Z', 1)] }),
    fact('PAY-7', 'other', { typeName: 'Sub-task', parentId: 'id-PAY-6', slices: [wl('2026-10-09T11:00:00Z', 4)] }),
    // an incident with no area linked to a Payments bug and a Checkout bug: half of 6 h each
    fact('INC-1', 'incident', { linkedKeys: ['PAY-1', 'CHK-1'], slices: [wl('2026-10-10T09:00:00Z', 6)] }),
    fact('CHK-1', 'bug', { components: ['Checkout'], slices: [wl('2026-10-06T09:00:00Z', 8)] }),
    // debt work: invested, never a leak
    fact('PAY-8', 'debt', { labels: ['tech-debt'], components: ['Payments'], slices: [wl('2026-10-16T09:00:00Z', 5)] }),
    // no area at all
    fact('ORPHAN-1', 'bug', { slices: [wl('2026-10-06T09:00:00Z', 2)] }),
  ];
}

describe('computeMap: unplanned hours with receipts', () => {
  const m = computeMap(octoberFacts(), settings(), OCT, NOW);
  const pay = area(m, 'payments');
  const chk = area(m, 'checkout');

  it('counts bugs, incidents and reopened work once each', () => {
    // bugs: PAY-1 5 + PAY-2 7 + PAY-3 5 + PAY-5 2 + PAY-6 (1 + 4) 5 = 24
    expect(pay.unplanned.bugs.hours).toBe(24);
    // incidents: half of INC-1's 6 h
    expect(pay.unplanned.incidents.hours).toBe(3);
    // reopened: only PAY-4's 4 h after its reopen; PAY-3 is a bug and stays in bugs
    expect(pay.unplanned.reopened.hours).toBe(4);
    expect(pay.unplanned.reopened.receipts.map((r) => r.issueKey)).toEqual(['PAY-4']);
    expect(pay.unplanned.total.hours).toBe(31);
    // one finished feature: no multiplier, no excess
    expect(pay.featureTax.status).toBe('too_few');
    expect(pay.featureTax.n).toBe(1);
    expect(pay.featureTax.multiplier).toBeUndefined();
    expect(pay.leak.hours).toBe(31);
    expect(pay.invested.hours).toBe(5);
    // all hours: 24 + 3 + PAY-4's 14 + PAY-8's 5 = 46
    expect(pay.allHours).toBe(46);
    expect(pay.leakShare).toBe(0.674); // 31 / 46
    expect(pay.issueCount).toBe(8); // PAY-1..6, PAY-8, INC-1
  });

  it('an issue in two areas carries half weight and says so', () => {
    const r = pay.unplanned.bugs.receipts.find((x) => x.issueKey === 'PAY-2');
    expect(r).toMatchObject({ hours: 14, weight: 0.5, contribution: 7 });
    expect(r?.reason).toContain('half of 14 h');
    expect(r?.reason).toContain('also in Checkout');
    // Checkout: PAY-2 7 + CHK-1 8 bugs, INC-1 3 incident
    expect(chk.unplanned.bugs.hours).toBe(15);
    expect(chk.leak.hours).toBe(18);
  });

  it('a sub-task rolls into its parent', () => {
    const r = pay.unplanned.bugs.receipts.find((x) => x.issueKey === 'PAY-6');
    expect(r?.contribution).toBe(5);
    expect(r?.reason).toContain('includes 1 sub-task');
    expect(m.areas.flatMap((a) => a.unplanned.total.receipts).some((x) => x.issueKey === 'PAY-7')).toBe(false);
  });

  it('an incident with no area inherits from the issues it links to', () => {
    const r = pay.unplanned.incidents.receipts[0];
    expect(r).toMatchObject({ issueKey: 'INC-1', weight: 0.5, contribution: 3 });
    expect(r?.reason).toContain('linked to CHK-1, PAY-1');
  });

  it('a slice crossing the period boundary counts pro rata', () => {
    expect(pay.unplanned.bugs.receipts.find((x) => x.issueKey === 'PAY-5')?.contribution).toBe(2);
  });

  it('issues with no area go to an explicit bucket, listed last', () => {
    expect(m.areas.map((a) => a.area.id)).toEqual(['payments', 'checkout', 'no-area']);
    const none = area(m, 'no-area');
    expect(none.area).toEqual({ id: 'no-area', name: 'No area', source: 'none' });
    expect(none.leak.hours).toBe(2);
    expect(m.notes.some((n) => n.startsWith('1 issue has no area'))).toBe(true);
  });

  it('totals add up from the areas', () => {
    expect(m.totals.leak).toBe(51); // 31 + 18 + 2
    expect(m.totals.allHours).toBe(66); // 46 + 18 + 2
    expect(m.totals.issues).toBe(10);
    expect(m.totals.hoursSource).toBe('logged');
  });

  it('weekly series, Monday-based, clipped to the period', () => {
    expect(pay.weekly.map((w) => w.weekStart)).toEqual(['2026-09-28', '2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26']);
    // 28 Sep week: PAY-5's 2 h on 1 Oct. 5 Oct week: PAY-1 5, PAY-2 7, PAY-3 2, PAY-6 5, INC-1 3 = 22. 12 Oct week: PAY-3 3 + PAY-4 4 = 7
    expect(pay.weekly.map((w) => w.unplanned)).toEqual([2, 22, 7, 0, 0]);
    expect(pay.weekly.map((w) => w.leak)).toEqual([2, 22, 7, 0, 0]);
    // all: + PAY-4's 10 h in the 5 Oct week, + PAY-8's 5 h in the 12 Oct week
    expect(pay.weekly.map((w) => w.all)).toEqual([2, 32, 12, 0, 0]);
    expect(pay.weekly.map((w) => w.featuresDone)).toEqual([0, 0, 0, 1, 0]);
  });

  it('every number equals the sum of its receipts', () => {
    for (const a of m.areas) for (const x of measures(a)) expect(balanced(x)).toBe(true);
    expect(pay.leak.receipts.reduce((t, r) => t + r.contribution * 10, 0)).toBeCloseTo(310, 6);
  });

  it('money only with a rate', () => {
    expect(pay.money).toBeUndefined();
    const withRate = computeMap(octoberFacts(), settings({ hourlyRate: 100, currency: 'EUR' }), OCT, NOW);
    expect(area(withRate, 'payments').money).toBe(3100);
  });

  it('is deterministic byte for byte, whatever the input order', () => {
    const a = JSON.stringify(computeMap(octoberFacts(), settings(), OCT, NOW));
    const b = JSON.stringify(computeMap(octoberFacts().reverse(), settings(), OCT, NOW));
    expect(b).toBe(a);
    expect(JSON.stringify(computeMap(octoberFacts(), settings(), OCT, NOW))).toBe(a);
  });
});

describe('computeMap: the canary breaks it', () => {
  afterEach(() => {
    delete process.env.UNDERTOW_BREAK;
  });
  it('UNDERTOW_BREAK=reopen double-counts the reopened bug', () => {
    process.env.UNDERTOW_BREAK = 'reopen';
    const pay = area(computeMap(octoberFacts(), settings(), OCT, NOW), 'payments');
    // PAY-3's 3 h after its reopen now land in reopened as well: 31 + 3
    expect(pay.unplanned.total.hours).toBe(34);
  });
});

// Features finished in October, all logged on 5 Oct. `n` features of `h` hours in one component.
function features(prefix: string, comp: string, hours: number[], points?: number) {
  return hours.map((h, i) =>
    fact(`${prefix}-${i + 1}`, 'feature', {
      components: [comp],
      doneAt: '2026-10-21T10:00:00Z',
      slices: [wl('2026-10-05T09:00:00Z', h)],
      ...(points ? { points } : {}),
    }),
  );
}

describe('computeMap: feature tax', () => {
  it('clear: six 20 h features against six 10 h features elsewhere = 2.0× and 60 h of excess', () => {
    const facts = [...features('SRCH', 'Search', [20, 20, 20, 20, 20, 20]), ...features('AUTH', 'Auth', [10, 10, 10, 10, 10, 10])];
    facts.push(fact('SRCH-99', 'bug', { components: ['Search'], slices: [wl('2026-10-06T09:00:00Z', 5)] }));
    const m = computeMap(facts, settings(), OCT, NOW);
    const s = area(m, 'search');
    // every bootstrap resample has median 20 / median 10, so the range is exactly 2.0–2.0
    expect(s.featureTax).toMatchObject({ status: 'clear', n: 6, multiplier: 2, low: 2, high: 2, medianHours: 20, medianHoursRest: 10, perPoint: false });
    // excess = 6 × (20 − 10) = 60, 10 h per feature
    expect(s.featureTax.excess.hours).toBe(60);
    expect(s.featureTax.excess.receipts.map((r) => r.contribution)).toEqual([10, 10, 10, 10, 10, 10]);
    expect(s.featureTax.excess.receipts[0]?.reason).toContain('a typical feature elsewhere takes 10 h');
    // leak = 5 h bug + 60 h feature tax; the excess lands in the week the features were done (19 Oct)
    expect(s.leak.hours).toBe(65);
    expect(s.weekly.find((w) => w.weekStart === '2026-10-19')?.leak).toBe(60);
    expect(balanced(s.leak)).toBe(true);
    // Auth runs at 0.5×: unclear, nothing counted
    const a = area(m, 'auth');
    expect(a.featureTax).toMatchObject({ status: 'unclear', multiplier: 0.5, low: 0.5, high: 0.5 });
    expect(a.featureTax.excess.hours).toBe(0);
    expect(a.leak.hours).toBe(0);
  });

  it('under five features: no multiplier, the features still listed at zero', () => {
    const facts = [...features('MOB', 'Mobile', [30, 40, 50]), ...features('AUTH', 'Auth', [10, 10, 10, 10, 10, 10])];
    const t = area(computeMap(facts, settings(), OCT, NOW), 'mobile').featureTax;
    expect(t.status).toBe('too_few');
    expect(t.n).toBe(3);
    expect(t.multiplier).toBeUndefined();
    expect(t.low).toBeUndefined();
    expect(t.medianHours).toBe(40);
    expect(t.excess.hours).toBe(0);
    expect(t.excess.receipts).toHaveLength(3);
    expect(t.excess.receipts[0]?.reason).toContain('3 finished features here, at least 5 are needed');
  });

  it('unclear: a range that includes 1.0 is shown but not counted', () => {
    // median 10 vs 10 = 1.0×; a resample's median is 5 or 40 in about 32% of draws each, so the 80% range is 0.5–4.0
    const facts = [...features('RPT', 'Reporting', [5, 5, 10, 40, 40]), ...features('AUTH', 'Auth', [10, 10, 10, 10, 10, 10])];
    const t = area(computeMap(facts, settings(), OCT, NOW), 'reporting').featureTax;
    expect(t).toMatchObject({ status: 'unclear', n: 5, multiplier: 1, low: 0.5, high: 4 });
    expect(t.excess.hours).toBe(0);
  });

  it('per story point when at least 60% of finished features have points', () => {
    // 20 h / 2 points = 10 h per point here, 10 h / 2 points = 5 elsewhere: 2.0×, excess = 6 × 2 points × 5 h = 60
    const facts = [...features('SRCH', 'Search', [20, 20, 20, 20, 20, 20], 2), ...features('AUTH', 'Auth', [10, 10, 10, 10, 10, 10], 2)];
    const m = computeMap(facts, settings(), OCT, NOW);
    const t = area(m, 'search').featureTax;
    expect(t).toMatchObject({ status: 'clear', perPoint: true, multiplier: 2, medianHours: 10, medianHoursRest: 5 });
    expect(t.excess.hours).toBe(60);
    expect(m.notes.some((n) => n.includes('per story point'))).toBe(true);
  });

  it('a reopened feature: work after the reopen is not part of its effort', () => {
    const facts = [
      ...features('SRCH', 'Search', [20, 20, 20, 20, 20]),
      fact('SRCH-9', 'feature', {
        components: ['Search'],
        doneAt: '2026-10-21T10:00:00Z',
        reopenedAt: ['2026-10-14T00:00:00Z'],
        slices: [wl('2026-10-05T09:00:00Z', 20), wl('2026-10-15T09:00:00Z', 30)],
      }),
      ...features('AUTH', 'Auth', [10, 10, 10, 10, 10, 10]),
    ];
    const s = area(computeMap(facts, settings(), OCT, NOW), 'search');
    // effort 20 (not 50): the median stays 20, excess 6 × 10 = 60; the 30 h are reopened work
    expect(s.featureTax.excess.hours).toBe(60);
    expect(s.unplanned.reopened.hours).toBe(30);
    expect(s.leak.hours).toBe(90);
  });
});

describe('hours: estimate rule, logged share, rounding', () => {
  it('splits an assignee\'s working hours between parallel issues, Mon–Fri, 8 h a day', () => {
    const out = estimateSlices([
      // A: X alone 9–13 on Mon (4 h), X and Y share 13–17 (2 h each), Y alone all Tuesday (8 h)
      { issueId: 'X', assigneeId: 'A', from: '2026-10-05T09:00:00Z', to: '2026-10-05T17:00:00Z' },
      { issueId: 'Y', assigneeId: 'A', from: '2026-10-05T13:00:00Z', to: '2026-10-06T17:00:00Z' },
      // unassigned: never split, Mon + Tue = 16 h
      { issueId: 'Z', from: '2026-10-05T00:00:00Z', to: '2026-10-07T00:00:00Z' },
      // B: Friday to Monday, the weekend does not count: 8 + 8
      { issueId: 'W', assigneeId: 'B', from: '2026-10-09T09:00:00Z', to: '2026-10-12T17:00:00Z' },
    ]);
    const hours = (id: string): number => (out[id] ?? []).reduce((t, s) => t + s.seconds, 0) / 3600;
    expect(hours('X')).toBe(6);
    expect(hours('Y')).toBe(10);
    expect(hours('Z')).toBe(16);
    expect(hours('W')).toBe(16);
    expect(out.W?.map((s) => s.started)).toEqual(['2026-10-09T09:00:00.000Z', '2026-10-12T09:00:00.000Z']);
    expect(out.X?.every((s) => s.source === 'status')).toBe(true);
  });

  it('working hours follow the site timezone', () => {
    // UTC+3: 06:00–14:00 UTC is 09:00–17:00 local
    const out = estimateSlices([{ issueId: 'X', from: '2026-10-05T00:00:00Z', to: '2026-10-05T23:59:00Z' }], { utcOffsetMinutes: 180 });
    expect(out.X).toEqual([{ id: 'X:est:2026-10-05', started: '2026-10-05T06:00:00.000Z', seconds: 8 * 3600, source: 'status' }]);
  });

  it('a site with zero worklogs: every number is an estimate', () => {
    const sl = estimateSlices([
      { issueId: 'id-PAY-1', assigneeId: 'A', from: '2026-10-05T09:00:00Z', to: '2026-10-05T17:00:00Z' },
      { issueId: 'id-PAY-2', assigneeId: 'A', from: '2026-10-05T13:00:00Z', to: '2026-10-06T17:00:00Z' },
    ]);
    const facts = [
      fact('PAY-1', 'bug', { components: ['Payments'], hoursSource: 'estimate', slices: sl['id-PAY-1'] ?? [] }),
      fact('PAY-2', 'bug', { components: ['Payments'], hoursSource: 'estimate', slices: sl['id-PAY-2'] ?? [] }),
    ];
    const m = computeMap(facts, settings(), OCT, NOW);
    const p = area(m, 'payments');
    expect(p.unplanned.bugs.hours).toBe(16); // 6 + 10
    expect(p.leak).toMatchObject({ hoursSource: 'estimate', loggedShare: 0 });
    expect(p.leak.receipts.every((r) => r.hoursSource === 'estimate')).toBe(true);
    expect(p.leak.receipts[0]?.reason).toContain('estimated from time in progress');
    expect(m.notes.some((n) => n.includes('estimated from time in progress'))).toBe(true);
    expect(m.totals.hoursSource).toBe('estimate');
  });

  it('a site with only worklogs: logged everywhere; mixed numbers carry the logged share', () => {
    const logged = computeMap(octoberFacts(), settings(), OCT, NOW);
    for (const a of logged.areas) expect(a.leak).toMatchObject({ hoursSource: 'logged', loggedShare: 1 });
    expect(logged.notes.some((n) => n.includes('estimated'))).toBe(false);
    const mixed = computeMap(
      [fact('PAY-1', 'bug', { components: ['Payments'], slices: [wl('2026-10-05T09:00:00Z', 6)] }), fact('PAY-2', 'bug', { components: ['Payments'], slices: [st('2026-10-05T09:00:00Z', 2)] })],
      settings(),
      OCT,
      NOW,
    );
    expect(area(mixed, 'payments').leak).toMatchObject({ hours: 8, hoursSource: 'mixed', loggedShare: 0.75 });
  });

  it('rounds by largest remainder so the receipts still sum to the number', () => {
    // three 20-minute bugs: 1.0 h in total, receipts 0.4 + 0.3 + 0.3 (the first key takes the spare tenth)
    const facts = [1, 2, 3].map((i) => fact(`PAY-${i}`, 'bug', { components: ['Payments'], slices: [wl('2026-10-05T09:00:00Z', 1 / 3)] }));
    const p = area(computeMap(facts, settings(), OCT, NOW), 'payments');
    expect(p.leak.hours).toBe(1);
    expect(p.leak.receipts.map((r) => [r.issueKey, r.contribution])).toEqual([
      ['PAY-1', 0.4],
      ['PAY-2', 0.3],
      ['PAY-3', 0.3],
    ]);
  });
});

describe('estimate cap: one stretch in progress counts at most 10 working days', () => {
  const hours = (out: Record<string, { seconds: number }[]>, id: string): number => (out[id] ?? []).reduce((t, s) => t + s.seconds, 0) / 3600;

  it('an open stretch with no last update stops after 10 working days', () => {
    // Mon 5 Oct to today, still open: 5–9 Oct and 12–16 Oct = 10 working days × 8 h = 80 h, then nothing
    const out = estimateSlices([{ issueId: 'X', from: '2026-10-05T09:00:00Z', to: NOW, open: true }]);
    expect(hours(out, 'X')).toBe(80);
    expect(out.X?.at(-1)?.started).toBe('2026-10-16T09:00:00.000Z');
    expect(out.X?.every((s) => s.id.endsWith(':capped'))).toBe(true);
  });

  it('an open stretch stops at the issue\'s last update', () => {
    // last update Wed 7 Oct 13:00: Mon 8 + Tue 8 + Wed 9–13 = 20 h, not capped
    const out = estimateSlices([{ issueId: 'X', from: '2026-10-05T09:00:00Z', to: NOW, open: true, updatedAt: '2026-10-07T13:00:00Z' }]);
    expect(hours(out, 'X')).toBe(20);
    expect(out.X?.some((s) => s.id.includes(':capped'))).toBe(false);
  });

  it('a closed stretch of 12 working days is capped; exactly 10 is not', () => {
    // 5 Oct 09:00 to Tue 20 Oct 17:00 = 12 working days -> 80 h; to Fri 16 Oct 17:00 = 10 working days -> 80 h, uncapped
    const twelve = estimateSlices([{ issueId: 'X', from: '2026-10-05T09:00:00Z', to: '2026-10-20T17:00:00Z' }]);
    const ten = estimateSlices([{ issueId: 'X', from: '2026-10-05T09:00:00Z', to: '2026-10-16T17:00:00Z' }]);
    expect(hours(twelve, 'X')).toBe(80);
    expect(twelve.X?.[0]?.id).toBe('X:est:2026-10-05:capped');
    expect(hours(ten, 'X')).toBe(80);
    expect(ten.X?.[0]?.id).toBe('X:est:2026-10-05');
  });

  it('the cap comes before the per-assignee split', () => {
    // A has X for 15 working days (capped at Fri 16 Oct 17:00) and Y for the first week:
    // 5–9 Oct shared, 4 h each a day; 12–16 Oct X alone, 8 h a day. X = 20 + 40 = 60, Y = 20
    const out = estimateSlices([
      { issueId: 'X', assigneeId: 'A', from: '2026-10-05T09:00:00Z', to: '2026-10-23T17:00:00Z' },
      { issueId: 'Y', assigneeId: 'A', from: '2026-10-05T09:00:00Z', to: '2026-10-09T17:00:00Z' },
    ]);
    expect(hours(out, 'X')).toBe(60);
    expect(hours(out, 'Y')).toBe(20);
    expect(out.Y?.some((s) => s.id.includes(':capped'))).toBe(false);
  });

  it('an issue stuck in progress for years adds nothing to the last 90 days, and a capped receipt says so', () => {
    const stuck = estimateSlices([{ issueId: 'id-PLAT-1', from: '2024-01-08T09:00:00Z', to: NOW, open: true }]);
    const recent = estimateSlices([{ issueId: 'id-PAY-1', from: '2026-10-05T09:00:00Z', to: '2026-10-30T17:00:00Z' }]);
    const facts = [
      fact('PLAT-1', 'other', { components: ['Platform'], hoursSource: 'estimate', slices: stuck['id-PLAT-1'] ?? [] }),
      fact('PAY-1', 'bug', { components: ['Payments'], hoursSource: 'estimate', slices: recent['id-PAY-1'] ?? [] }),
    ];
    // PLAT-1: 80 h in January 2024 and none since (it was 8 h every working day before the cap)
    expect(computeMap(facts, settings(), 'last-90d', NOW).areas.find((a) => a.area.id === 'platform')).toBeUndefined();
    // PAY-1: 5–30 Oct is 20 working days, capped at 10 = 80 h
    const r = area(computeMap(facts, settings(), OCT, NOW), 'payments').unplanned.bugs.receipts[0];
    expect(r?.contribution).toBe(80);
    expect(r?.reason).toBe('Bug: 80 h in the period; estimated from time in progress; capped at 10 working days in progress');
  });
});

describe('where the hours come from, for the whole map', () => {
  const other = (key: string, slices: ReturnType<typeof wl>[]) => fact(key, 'other', { components: ['Payments'], slices });

  it('an all-estimate map that leaks nothing says estimate, not logged', () => {
    const m = computeMap([other('PAY-1', [st('2026-10-05T09:00:00Z', 8)])], settings(), OCT, NOW);
    expect(m.totals).toMatchObject({ leak: 0, allHours: 8, hoursSource: 'estimate' });
    expect(area(m, 'payments').leak).toMatchObject({ hours: 0, hoursSource: 'estimate', loggedShare: 0 });
  });

  it('an all-logged map says logged', () => {
    const m = computeMap([other('PAY-1', [wl('2026-10-05T09:00:00Z', 8)])], settings(), OCT, NOW);
    expect(m.totals.hoursSource).toBe('logged');
    expect(area(m, 'payments').leak).toMatchObject({ hoursSource: 'logged', loggedShare: 1 });
  });

  it('a mixed map says mixed, with the logged share of its hours', () => {
    // 6 h logged + 2 h estimated, nothing leaked: 75% logged
    const m = computeMap([other('PAY-1', [wl('2026-10-05T09:00:00Z', 6)]), other('PAY-2', [st('2026-10-05T09:00:00Z', 2)])], settings(), OCT, NOW);
    expect(m.totals.hoursSource).toBe('mixed');
    expect(area(m, 'payments').leak).toMatchObject({ hoursSource: 'mixed', loggedShare: 0.75 });
  });

  it('when the map leaks, the headline number decides: an estimated bug on a logged product is an estimate', () => {
    const m = computeMap(
      [other('PAY-1', [wl('2026-10-05T09:00:00Z', 40)]), fact('PAY-2', 'bug', { components: ['Payments'], slices: [st('2026-10-05T09:00:00Z', 2)] })],
      settings(),
      OCT,
      NOW,
    );
    expect(m.totals).toMatchObject({ leak: 2, hoursSource: 'estimate' });
  });
});

describe('areas and periods', () => {
  it('auto picks components when half the issues have one, else epics', () => {
    const comp = [fact('A-1', 'bug', { components: ['X'] }), fact('A-2', 'bug', { components: ['Y'] }), fact('A-3', 'bug', { epicKey: 'E-1' }), fact('A-4', 'bug')];
    expect(chooseAreaSource(comp, settings({ areaSource: 'auto' }))).toMatchObject({ source: 'component', coverage: 0.5 });
    const epic = [fact('A-1', 'bug', { components: ['X'] }), fact('A-2', 'bug', { epicKey: 'E-1' }), fact('A-3', 'bug', { epicKey: 'E-1' }), fact('A-4', 'bug', { epicKey: 'E-2' })];
    const c = chooseAreaSource(epic, settings({ areaSource: 'auto' }));
    expect(c).toMatchObject({ source: 'epic', coverage: 0.75 });
    expect(c.reason).toContain('parent epics');
  });

  it('labels with a prefix become areas; an incident matches an area by its label', () => {
    const facts = [
      fact('A-1', 'bug', { labels: ['area:Payments', 'flaky'], slices: [wl('2026-10-05T09:00:00Z', 2)] }),
      fact('INC-1', 'incident', { labels: ['payments'], slices: [wl('2026-10-05T09:00:00Z', 4)] }),
    ];
    const m = computeMap(facts, settings({ areaSource: 'label', labelPrefix: 'area:' }), OCT, NOW);
    expect(m.areas.map((a) => [a.area.id, a.area.source, a.leak.hours])).toEqual([['payments', 'label', 6]]);
    expect(area(m, 'payments').unplanned.incidents.receipts[0]?.reason).toContain('area matched from "payments"');
    expect(withAreas(facts, settings({ areaSource: 'label', labelPrefix: 'area:' })).map((f) => f.areas)).toEqual([['payments'], ['payments']]);
  });

  it('periods: rolling days end with today, quarters and custom ranges are calendar dates', () => {
    expect(periodRange('last-90d', NOW)).toEqual({ key: 'last-90d', from: '2026-09-11T00:00:00.000Z', to: '2026-12-10T00:00:00.000Z', label: 'Last 90 days' });
    expect(periodRange('q:2026-Q3', NOW)).toEqual({ key: 'q:2026-Q3', from: '2026-07-01T00:00:00.000Z', to: '2026-10-01T00:00:00.000Z', label: 'Q3 2026' });
    expect(periodRange(OCT, NOW).label).toBe('1 Oct – 31 Oct 2026');
    expect(periodRange('custom:2025-12-01_2026-01-31', NOW).label).toBe('1 Dec 2025 – 31 Jan 2026');
    expect(() => periodRange('last-7d' as never, NOW)).toThrow(EngineError);
    expect(() => periodRange('custom:2026-02-30_2026-03-01', NOW)).toThrow(EngineError);
  });
});
