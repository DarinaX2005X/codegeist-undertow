// planCase, verdict and similarIssues on hand-built inputs; expected values worked out by hand in the comments.
import { describe, expect, it } from 'vitest';
import { computeMap } from '../map';
import { planCase, NO_CASE_SENTENCE } from '../plan';
import { verdict, type CaseRow } from '../verdict';
import { similarIssues, jaccard } from '../similar';
import { EngineError, tokenize } from '../util';
import type { CasePlan, WeeklyPoint } from '../types';
import { NOW, fact, settings, wl } from './testkit';

// Four full weeks: Mon 5 Oct .. Sun 1 Nov 2026.
const P = 'custom:2026-10-05_2026-11-01' as const;
const D = (day: string): string => `2026-${day}T09:00:00Z`;

function product() {
  return [
    // Payments, 100 h in the period, 54 h unplanned:
    // refund webhook cluster (tokens), 24 h in the 5 Oct week
    fact('PAY-1', 'bug', { components: ['Payments'], summary: 'Refund webhook retried twice after 504 from gateway', slices: [wl(D('10-05'), 10)] }),
    fact('PAY-2', 'bug', { components: ['Payments'], summary: 'Refund webhook times out on partial refunds', slices: [wl(D('10-06'), 8)] }),
    fact('PAY-3', 'bug', { components: ['Payments'], summary: 'Duplicate refund webhook from gateway', slices: [wl(D('10-07'), 6)] }),
    // a label cluster (areas are components here, so labels split an area), 12 h in the 12 Oct week
    fact('PAY-4', 'bug', { components: ['Payments'], labels: ['card-vault'], summary: 'Card token expired at checkout', slices: [wl(D('10-12'), 7)] }),
    fact('PAY-5', 'bug', { components: ['Payments'], labels: ['card-vault'], summary: 'Vault timeout on save card', slices: [wl(D('10-13'), 5)] }),
    // currency cluster, 9 h in the 19 Oct week
    fact('PAY-6', 'bug', { components: ['Payments'], summary: 'Currency rounding in invoice totals', slices: [wl(D('10-19'), 4)] }),
    fact('PAY-7', 'bug', { components: ['Payments'], summary: 'Currency mismatch in payout report', slices: [wl(D('10-20'), 3)] }),
    fact('PAY-8', 'bug', { components: ['Payments'], summary: 'Wrong currency symbol on receipt', slices: [wl(D('10-21'), 2)] }),
    // no cluster: 9 h in the 26 Oct week, 9 / 54 = 16.7% of the unplanned hours, so a "remaining hot spots" story
    fact('PAY-9', 'bug', { components: ['Payments'], summary: 'Timeout on statement export', slices: [wl(D('10-26'), 6)] }),
    fact('PAY-10', 'bug', { components: ['Payments'], summary: 'Statement export slow', slices: [wl(D('10-27'), 3)] }),
    fact('PAY-20', 'other', { components: ['Payments'], summary: 'Quarterly PCI review', slices: [wl(D('10-08'), 46)] }),
    // Checkout 10 / 100, Search 20 / 100, Auth 30 / 100
    fact('CHK-1', 'bug', { components: ['Checkout'], summary: 'Coupon field loses focus', slices: [wl(D('10-06'), 10)] }),
    fact('CHK-2', 'other', { components: ['Checkout'], summary: 'Checkout analytics', slices: [wl(D('10-06'), 90)] }),
    fact('SRCH-1', 'bug', { components: ['Search'], summary: 'Refund search shows stale results', slices: [wl(D('10-06'), 20)] }),
    fact('SRCH-2', 'other', { components: ['Search'], summary: 'Search tuning', slices: [wl(D('10-06'), 80)] }),
    fact('AUTH-1', 'bug', { components: ['Auth'], summary: 'Login loop on expired session', slices: [wl(D('10-06'), 30)] }),
    fact('AUTH-2', 'other', { components: ['Auth'], summary: 'SSO setup', slices: [wl(D('10-06'), 70)] }),
    // three finished features in Checkout, worked in September: the ordinary feature elsewhere is 16 h
    ...[12, 16, 20].map((h, i) =>
      fact(`CHK-${10 + i}`, 'feature', { components: ['Checkout'], summary: `Checkout feature ${i}`, doneAt: '2026-10-20T10:00:00Z', slices: [wl('2026-09-14T09:00:00Z', h)] }),
    ),
  ];
}

describe('planCase', () => {
  const facts = product();
  const map = computeMap(facts, settings(), P, NOW);
  const plan = planCase(map, facts, 'payments', settings());

  it('under epics, a sub-component keys a cluster', () => {
    // every issue under its project's epic; the two card-vault bugs carry a "Card vault" component instead of the label
    const byEpic = product().map((f) => ({ ...f, epicKey: `${f.projectKey}-500`, labels: [], components: f.labels.includes('card-vault') ? ['Card vault'] : [] }));
    const s = settings({ areaSource: 'epic' });
    const m = computeMap(byEpic, s, P, NOW);
    const p = planCase(m, byEpic, 'pay-500', s);
    expect(p.stories.find((x) => x.clusterKey === 'component:Card vault')?.title).toBe('Rework Card vault in PAY-500');
  });

  it('builds stories from deterministic clusters: tokens, labels, then the remainder', () => {
    expect(plan.stories.map((s) => [s.title, s.clusterKey, s.receipts.map((r) => r.issueKey)])).toEqual([
      // "refund" is in 3 of Payments' 10 unplanned issues and 1 of the other 3: not twice as frequent, so "webhook" keys
      // the cluster; "refund" is shared by all three summaries and comes first in them, so the title says "refund webhook"
      ['Rework refund webhook handling in Payments', 'token:webhook', ['PAY-1', 'PAY-2', 'PAY-3']],
      ['Rework card vault in Payments', 'label:card-vault', ['PAY-4', 'PAY-5']],
      ['Rework currency handling in Payments', 'token:currency', ['PAY-6', 'PAY-7', 'PAY-8']],
      ['Stabilise remaining hot spots in Payments', 'remainder', ['PAY-9', 'PAY-10']],
    ]);
  });

  it('sizes each story like the median finished feature elsewhere', () => {
    expect(plan.stories.map((s) => s.costHours)).toEqual([16, 16, 16, 16]);
    expect(plan.stories[0]?.costReason).toContain('median 16 h over 3 features');
    expect(plan.costHours).toBe(64);
  });

  it('target, savings and payback range', () => {
    // shares: Payments 0.54, others 0.1 / 0.2 / 0.3 -> target 0.2
    expect(plan.currentShare).toBe(0.54);
    expect(plan.targetShare).toBe(0.2);
    // 25 h a week; (0.54 − 0.2) × 25 = 8.5 h a week
    // weekly leak 24, 12, 9, 9: P25 = 9, P75 = 15; minus the target's 5 h a week: 4 and 10
    expect(plan.savingsPerWeek).toEqual({ mid: 8.5, low: 4, high: 10 });
    // 64 / 8.5 = 7.5; 64 / 10 = 6.4; 64 / 4 = 16
    expect(plan.paybackWeeks).toEqual({ mid: 7.5, low: 6.4, high: 16 });
    expect(plan.afterWindowWeeks).toBe(6);
    expect(plan.money).toBeUndefined();
  });

  it('overrides: an edited story cost, another target, the window, a rate', () => {
    const p = planCase(map, facts, 'payments', settings({ hourlyRate: 90, currency: 'EUR' }), { storyCosts: { 'token:webhook': 30 }, targetShare: 0.3, afterWindowWeeks: 20 });
    expect(p.stories[0]).toMatchObject({ costHours: 30, costReason: 'Edited' });
    expect(p.costHours).toBe(78); // 30 + 3 × 16
    expect(p.savingsPerWeek.mid).toBe(6); // (0.54 − 0.3) × 25
    expect(p.afterWindowWeeks).toBe(12); // clamped to 4..12
    expect(p.money).toEqual({ rate: 90, currency: 'EUR' });
  });

  it('a typical area has no case', () => {
    // Checkout 0.1 against the median of 0.54, 0.2, 0.3 = 0.3
    const p: CasePlan = planCase(map, facts, 'checkout', settings());
    expect(p.paybackWeeks).toBeNull();
    expect(p.stories).toEqual([]);
    expect(NO_CASE_SENTENCE).toBe('This area leaks no more than a typical area');
  });

  it('unknown areas and the No area bucket are refused', () => {
    expect(() => planCase(map, facts, 'nowhere', settings())).toThrow(EngineError);
    expect(() => planCase(map, facts, 'no-area', settings())).toThrow(EngineError);
  });

  it('with no finished features anywhere, the story cost is an assumption that says so', () => {
    const noFeatures = facts.filter((f) => f.kind !== 'feature');
    const m = computeMap(noFeatures, settings(), P, NOW);
    const p = planCase(m, noFeatures, 'payments', settings());
    expect(p.stories[0]?.costHours).toBe(40);
    expect(p.stories[0]?.costReason).toContain('assumed');
  });

  it('is deterministic', () => {
    expect(JSON.stringify(planCase(computeMap([...facts].reverse(), settings(), P, NOW), [...facts].reverse(), 'payments', settings()))).toBe(JSON.stringify(plan));
  });
});

// ---------------- verdict ----------------

function caseRow(over: Partial<CaseRow> = {}): CaseRow {
  const weeks = Array.from({ length: 12 }, (_, i) => ({
    weekStart: new Date(Date.UTC(2026, 6, 6) + i * 7 * 86_400_000).toISOString().slice(0, 10),
    leak: i % 2 ? 42 : 38, // share 0.38 / 0.42, mean 0.40
    all: 100,
  }));
  return {
    caseId: 'case-1',
    dataset: 'site',
    areaId: 'payments',
    areaName: 'Payments',
    createdAt: '2026-09-28T10:00:00.000Z',
    createdBy: 'acc-1',
    state: 'done',
    plan: { dataset: 'site', areaId: 'payments', periodKey: 'last-90d', stories: [], costHours: 64, savingsPerWeek: { mid: 8, low: 4, high: 10 }, paybackWeeks: { mid: 8, low: 6, high: 16 }, targetShare: 0.2, currentShare: 0.4, afterWindowWeeks: 6 },
    baseline: { weeks },
    epicKey: 'PAY-100',
    storyKeys: [],
    verdict: { state: 'waiting', weeksAfter: 0, windowWeeks: 6, beforeShare: 0.4, activityChanged: false, sentence: '' },
    version: 1,
    reworkDoneAt: '2026-10-01T15:00:00.000Z', // a Thursday: the first full week after starts Mon 5 Oct
    actualCostHours: 80,
    ...over,
  };
}

/** Weeks from Mon 5 Oct with the given leak hours and all hours. */
function after(leaks: number[], all = 100): WeeklyPoint[] {
  return leaks.map((leak, i) => ({ weekStart: new Date(Date.UTC(2026, 9, 5) + i * 7 * 86_400_000).toISOString().slice(0, 10), leak, unplanned: leak, all, featuresDone: 0 }));
}

const SIX_WEEKS_LATER = '2026-11-16T12:00:00.000Z'; // weeks of 5 Oct .. 9 Nov are complete

describe('verdict', () => {
  it('waits until the rework is done', () => {
    const v = verdict(caseRow({ reworkDoneAt: undefined }), [], SIX_WEEKS_LATER);
    expect(v.state).toBe('waiting');
    expect(v.sentence).toContain('epic PAY-100 is done');
  });

  it('measures "week n of W" until the window is full', () => {
    const v = verdict(caseRow(), after([20, 20, 20, 20]), '2026-10-26T12:00:00.000Z');
    expect(v.state).toBe('measuring');
    expect(v.weeksAfter).toBe(3); // 5, 12 and 19 Oct are complete
    expect(v.sentence).toContain('week 3 of 6');
    expect(v.afterShare).toBe(0.2);
  });

  it('paid off: share 0.40 -> 0.20, p < 0.1, a fall of 50%', () => {
    const v = verdict(caseRow(), after([18, 22, 18, 22, 18, 22]), SIX_WEEKS_LATER);
    expect(v.state).toBe('paid_off');
    expect(v).toMatchObject({ weeksAfter: 6, beforeShare: 0.4, afterShare: 0.2, changePct: -0.5, activityChanged: false });
    // every after-week is below every before-week: only the real split is as extreme, p = 1 / 2001
    expect(v.pValue).toBe(0.0005);
    // saved: sum of (0.40 − share) × 100 = 6 × 40 − 120 = 120 h, against 80 h spent
    expect(v.realisedSavingsHours).toBe(120);
    expect(v.actualCostHours).toBe(80);
    expect(v.paybackProgress).toBe(1.5);
    expect(v.sentence).toContain('fell by 50% (likely, p < 0.001)');
    expect(v.sentence).toContain('correlates');
  });

  it('requires the hours saved to cover the cost, even with a strong drop', () => {
    const v = verdict(caseRow({ actualCostHours: 150 }), after([18, 22, 18, 22, 18, 22]), SIX_WEEKS_LATER);
    expect(v).toMatchObject({ state: 'not_clear', realisedSavingsHours: 120, paybackProgress: 0.8 });
    expect(v.sentence).toContain('Another 30 h');
  });

  it('a backdated completion cannot use post-fix weeks to inflate the baseline', () => {
    const row = caseRow({ reworkDoneAt: '2026-07-13T12:00:00Z' });
    expect(verdict(row, [], SIX_WEEKS_LATER).beforeShare).toBe(0.38);
  });

  it('activity changed by more than 40%: never paid off alone', () => {
    const v = verdict(caseRow(), after([36, 44, 36, 44, 36, 44], 200), SIX_WEEKS_LATER);
    expect(v.activityChanged).toBe(true);
    expect(v.state).toBe('not_clear');
    expect(v.sentence).toContain('less reliable');
  });

  it('no improvement when the share did not fall', () => {
    const v = verdict(caseRow(), after([44, 46, 44, 46, 44, 46]), SIX_WEEKS_LATER);
    expect(v.state).toBe('no_improvement');
    expect(v.changePct).toBe(0.125); // 0.45 / 0.40 − 1
  });

  it('a fall under 20% is not a payoff even when it is clear', () => {
    const v = verdict(caseRow(), after([35, 37, 35, 37, 35, 37]), SIX_WEEKS_LATER);
    expect(v.changePct).toBe(-0.1);
    expect(v.state).toBe('not_clear');
  });

  it('a noisy fall says how often a real one is detected at this length', () => {
    const v = verdict(caseRow(), after([5, 60, 10, 55, 15, 35]), SIX_WEEKS_LATER);
    expect(v.state).toBe('not_clear');
    expect(v.pValue).toBeGreaterThan(0.1);
    expect(v.sentence).toContain('about 3 times in 4');
  });

  it('never says "caused", and is reproducible', () => {
    const inputs: [CaseRow, WeeklyPoint[]][] = [
      [caseRow(), after([18, 22, 18, 22, 18, 22])],
      [caseRow(), after([44, 46, 44, 46, 44, 46])],
      [caseRow(), after([5, 60, 10, 55, 15, 35])],
      [caseRow({ actualCostHours: undefined }), after([18, 22, 18])],
    ];
    for (const [row, w] of inputs) {
      const v = verdict(row, w, SIX_WEEKS_LATER);
      expect(v.sentence).not.toMatch(/caus/i);
      expect(JSON.stringify(verdict(row, w, SIX_WEEKS_LATER))).toBe(JSON.stringify(v));
    }
    expect(verdict(caseRow({ actualCostHours: undefined }), after([18, 22, 18, 22, 18, 22]), SIX_WEEKS_LATER).sentence).toContain('planned cost');
    // nothing logged on the epic yet is "not known", not "free": 120 h saved against the planned 64 h
    const zero = verdict(caseRow({ actualCostHours: 0 }), after([18, 22, 18, 22, 18, 22]), SIX_WEEKS_LATER);
    expect(zero).toMatchObject({ actualCostHours: 64, paybackProgress: 1.88 });
    expect(zero.sentence).toContain('188% of its planned cost');
  });
});

// ---------------- similar issues ----------------

describe('similarIssues', () => {
  const facts = [
    fact('PAY-1', 'bug', { components: ['Payments'], summary: 'Refund webhook retried twice after 504 from gateway', slices: [wl(D('10-05'), 10)] }),
    fact('PAY-2', 'bug', { components: ['Payments'], summary: 'Refund webhook times out', slices: [wl(D('10-06'), 8)] }),
    fact('PAY-3', 'bug', { components: ['Payments'], summary: 'Card token expired at checkout', slices: [wl(D('10-07'), 6)] }),
    fact('PAY-4', 'feature', { components: ['Payments'], summary: 'Refund webhook retries with backoff', slices: [wl(D('10-07'), 6)] }),
    fact('SRCH-1', 'bug', { components: ['Search'], summary: 'Refund webhook search index', slices: [wl(D('10-07'), 6)] }),
  ];
  const q = 'Refund webhook retried after gateway 504';

  it('tokenizes the same way as the clusters', () => {
    expect(tokenize(q)).toEqual(['gateway', 'refund', 'retried', 'webhook']);
    // "times", "out", "twice", "after", "from" and numbers carry no meaning
    expect(tokenize('Refund webhook times out')).toEqual(['refund', 'webhook']);
    expect(tokenize('Refund webhook retried twice after 504 from gateway')).toEqual(['gateway', 'refund', 'retried', 'webhook']);
  });

  it('ranks bugs and incidents of the area by Jaccard overlap, at least 0.2', () => {
    const s = similarIssues(q, facts, 'payments', 3, { settings: settings() });
    // PAY-1: the same 4 tokens = 1; PAY-2: 2 shared of 4 = 0.5; PAY-3: 0; PAY-4 is a feature; SRCH-1 another area
    expect(s.map((r) => [r.issueKey, r.reason])).toEqual([
      ['PAY-1', 'Similar wording (1): gateway, refund, retried, webhook'],
      ['PAY-2', 'Similar wording (0.5): refund, webhook'],
    ]);
    expect(s[0]).toMatchObject({ hours: 10, contribution: 10, hoursSource: 'logged' });
    expect(jaccard(tokenize(q), tokenize('Refund webhook times out'))).toBe(0.5);
    // "Card token expired at checkout" shares nothing; "Refund search index" shares 1 of 6 = 0.17 < 0.2
    expect(jaccard(tokenize(q), tokenize('Refund search index'))).toBeLessThan(0.2);
  });

  it('leaves out the issue asked about, and ties go to the costlier issue', () => {
    expect(similarIssues(q, facts, 'payments', 3, { settings: settings(), excludeKey: 'PAY-1' }).map((r) => r.issueKey)).toEqual(['PAY-2']);
    const twins = [
      fact('A-1', 'bug', { components: ['X'], summary: 'Refund webhook stuck', slices: [wl(D('10-05'), 2)] }),
      fact('A-2', 'bug', { components: ['X'], summary: 'Refund webhook stuck', slices: [wl(D('10-05'), 5)] }),
    ];
    expect(similarIssues('refund webhook stuck', twins, 'x', 3, { settings: settings() }).map((r) => r.issueKey)).toEqual(['A-2', 'A-1']);
    expect(similarIssues('', facts, 'payments')).toEqual([]);
  });
});
