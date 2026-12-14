import { describe, expect, it } from 'vitest';
import { computeMap } from '../engine';
import { anchorOf, loadSample, sampleSettings } from '../sample';
import { standing } from './warn';
import { statusFor } from './status';
import { caseIdFromContext, lozengeLabel, similarWords, splitSentence, windowEnd } from './words';

const now = '2026-12-14T10:00:00.000Z';
const map = computeMap(loadSample(anchorOf(now)), sampleSettings(), 'last-90d', now);

describe('warn rule on the sample', () => {
  it('warns on Payments only; a typical area and the runner-up stay quiet', () => {
    const warned = map.areas.filter((a) => standing(map.areas, a.area.id).warn).map((a) => a.area.id);
    expect(warned).toEqual(['payments']);
    expect(standing(map.areas, 'reporting').warn).toBe(false);
    expect(standing(map.areas, 'search').warn).toBe(false);
    expect(standing(map.areas, 'payments').rank).toBe(1);
  });
  it('needs other areas to compare with', () => {
    const one = map.areas.filter((a) => a.area.id === 'payments');
    expect(standing(one, 'payments').warn).toBe(false);
  });
});

describe('words', () => {
  it('lozenge stays short', () => {
    expect(lozengeLabel('Payments', 212.4)).toBe('Payments lost 212 h');
    expect(lozengeLabel('Customer notifications and webhooks', 12).length).toBeLessThanOrEqual(26);
  });
  it('quiet issues have no status', () => {
    expect(statusFor({ warn: false })).toEqual({});
  });
  it('splits the engine sentence', () => {
    const s = 'Not clear: after the rework, leak in Payments fell by 12% (p = 0.2). Hours worked in Payments changed by 46% since the rework, so this comparison is less reliable. Saved so far: 12 h, 10% of its cost.';
    const p = splitSentence(s);
    expect(p.caveat).toMatch(/less reliable/);
    expect(p.main).not.toMatch(/Saved so far|less reliable/);
  });
  it('reads similar words and the case id', () => {
    expect(similarWords('Similar wording (0.31): refund, webhook')).toEqual({ score: 0.31, words: ['refund', 'webhook'] });
    expect(caseIdFromContext({ config: { caseId: 'c1' } })).toBe('c1');
    expect(caseIdFromContext({ config: {} })).toBeUndefined();
  });
  it('window ends on a Monday', () => {
    expect(new Date(windowEnd('2026-11-04T10:00:00.000Z', 6)).getUTCDay()).toBe(1);
  });
});
