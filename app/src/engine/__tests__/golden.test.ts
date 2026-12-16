// The engine on the bundled sample: golden answers, the canary that proves the golden test catches a broken engine,
// the receipts invariant for every number of every standard period, and determinism.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { GOLDEN_ANCHOR, GOLDEN_NOW, diffGolden, goldenPeriods, sampleGolden, sampleMaps } from '../__fixtures__/golden';
import { computeMap } from '../map';
import { receiptsBalance } from '../receipts';
import type { AreaResult, Measure } from '../types';
import { loadSample, sampleSettings } from '../../sample/index';

const golden: unknown = JSON.parse(readFileSync(new URL('../__fixtures__/sample-golden.json', import.meta.url), 'utf8'));
const maps = sampleMaps();
const tenths = (h: number): number => Math.round(h * 10);

function numbers(a: AreaResult): [string, Measure][] {
  return [
    ['leak', a.leak],
    ['bugs', a.unplanned.bugs],
    ['incidents', a.unplanned.incidents],
    ['reopened', a.unplanned.reopened],
    ['unplanned', a.unplanned.total],
    ['featureExcess', a.featureTax.excess],
    ['invested', a.invested],
  ];
}

describe('golden answers on the bundled sample', () => {
  afterEach(() => {
    delete process.env.UNDERTOW_BREAK;
  });

  it('match sample-golden.json (regenerate only with npm run sample:golden)', () => {
    expect(diffGolden(golden, sampleGolden())).toEqual([]);
  });

  it('canary: UNDERTOW_BREAK=reopen double-counts reopened bugs and the golden test catches it', () => {
    const clean = sampleGolden();
    process.env.UNDERTOW_BREAK = 'reopen';
    const brokenRun = sampleGolden();
    // the golden comparison fails on the broken engine ...
    expect(diffGolden(golden, brokenRun).length).toBeGreaterThan(0);
    // ... and it fails because of reopened hours, not by accident
    const whatChanged = diffGolden(clean, brokenRun, 10_000);
    expect(whatChanged.some((d) => /\.reopened: /.test(d))).toBe(true);
  });
});

describe('every number of the sample stands on its receipts', () => {
  it.each(maps.map((m) => [m.period.key, m] as const))('%s', (_key, m) => {
    let leakTenths = 0;
    let allTenths = 0;
    for (const a of m.areas) {
      for (const [name, x] of numbers(a)) {
        expect(receiptsBalance(x), `${a.area.id} ${name}`).toBe(true);
        for (const r of x.receipts) {
          expect(r.weight, `${a.area.id} ${name} ${r.issueKey}`).toBeGreaterThan(0);
          expect(r.weight).toBeLessThanOrEqual(1);
          expect(r.contribution).toBeGreaterThanOrEqual(0);
        }
        const c = x.receipts.map((r) => r.contribution);
        expect(c).toEqual([...c].sort((p, q) => q - p));
      }
      const u = a.unplanned;
      expect(tenths(u.total.hours)).toBe(tenths(u.bugs.hours) + tenths(u.incidents.hours) + tenths(u.reopened.hours));
      const excess = a.featureTax.status === 'clear' ? tenths(a.featureTax.excess.hours) : 0;
      expect(tenths(a.leak.hours), a.area.id).toBe(tenths(u.total.hours) + excess);
      if (a.featureTax.status !== 'clear') expect(a.featureTax.excess.hours).toBe(0);
      if (a.featureTax.n < 5) expect(a.featureTax.multiplier).toBeUndefined();
      if (a.featureTax.multiplier !== undefined) expect(a.featureTax.low).toBeDefined();
      leakTenths += tenths(a.leak.hours);
      allTenths += tenths(a.allHours);
    }
    expect(tenths(m.totals.leak)).toBe(leakTenths);
    expect(tenths(m.totals.allHours)).toBe(allTenths);
  });
});

describe('determinism', () => {
  it('the same facts, settings, period and clock give byte-identical maps, whatever the input order', () => {
    const facts = loadSample(GOLDEN_ANCHOR);
    for (const p of goldenPeriods()) {
      const a = JSON.stringify(computeMap(facts, sampleSettings(), p, GOLDEN_NOW));
      expect(JSON.stringify(computeMap([...facts].reverse(), sampleSettings(), p, GOLDEN_NOW))).toBe(a);
    }
    expect(JSON.stringify(sampleGolden())).toBe(JSON.stringify(sampleGolden()));
  });
});

describe("the engine finds the sample's story on its own", () => {
  const g = sampleGolden();
  const ninety = maps.find((m) => m.period.key === 'last-90d');

  it('the worst area leaks most with a clear feature tax; another has a high multiplier it cannot be sure of', () => {
    const worst = ninety?.areas[0];
    expect(worst?.featureTax.status).toBe('clear');
    expect(worst?.featureTax.low ?? 0).toBeGreaterThan(1);
    const all = maps.flatMap((m) => m.areas);
    expect(all.some((a) => a.featureTax.status === 'unclear' && (a.featureTax.multiplier ?? 0) >= 1.4)).toBe(true);
  });

  it('a typical area has no case, the worst one does', () => {
    expect(g.caseOpen?.[0]?.caseOpen).toBe(true);
    expect(g.caseOpen?.some((x) => !x.caseOpen)).toBe(true);
  });

  it('Checkout improved but recovered only nine percent of its cost', () => {
    expect(g.cases.map((c) => c.state)).toEqual(['not_clear', 'not_clear']);
    expect(g.cases.find(c => c.areaId === 'checkout')).toMatchObject({ paybackProgress: 0.09, realisedSavingsHours: 15.5, actualCostHours: 170.5 });
    for (const c of g.cases) expect(c.sentence).not.toMatch(/caus/i);
  });
});
