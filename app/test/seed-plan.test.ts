import { describe, expect, it } from 'vitest';
import { estimateSlices } from '../src/engine';
import { anchorOf, sampleSource } from '../src/sample';
import { MAX_PROPERTY_BYTES, buildSeedPlan, packIntervals, statusPath } from '../src/jira/seed/plan';

const file = sampleSource();
const anchor = anchorOf('2026-12-14T10:00:00.000Z');

describe('plan of writes', () => {
  const plan = buildSeedPlan(file, { anchor, utcOffsetMinutes: 0 });

  it('stays inside the budget and orders creation so parents exist first', () => {
    expect(plan.counts.issues).toBeLessThan(500);
    expect(plan.counts.worklogs).toBeLessThan(2000);
    expect(plan.counts).toMatchObject({ epics: 23, issues: 467, worklogs: 1761, links: 35 });
    const levels = plan.issues.map((p) => p.level);
    expect(levels).toEqual([...levels].sort());
    const created = new Set<string>();
    for (const p of plan.issues) {
      if (p.parent) expect(created.has(`${p.parent.kind}:${p.parent.sampleId}`), p.sampleKey).toBe(true);
      created.add(`${p.role === 'epic' ? 'epic' : 'issue'}:${p.sampleId}`);
    }
  });

  it('keeps summaries and labels exactly the sample\'s, and the sample key in the property', () => {
    const byId = new Map(file.issues.map((i) => [i.id, i]));
    for (const p of plan.issues.filter((x) => x.role !== 'epic')) {
      const s = byId.get(p.sampleId);
      expect(p.summary).toBe(s?.summary);
      expect(p.labels).toEqual(s?.labels);
      expect(p.property.sampleKey).toBe(s?.key);
    }
  });

  it('every property fits Jira\'s limit and carries true dates', () => {
    for (const p of plan.issues) {
      expect(Buffer.byteLength(JSON.stringify(p.fullProperty ?? p.property))).toBeLessThan(MAX_PROPERTY_BYTES);
      expect(p.property.createdAt).toBeTruthy();
    }
    const reopened = plan.issues.find((p) => p.reopens > 0);
    expect(reopened?.property.reopenedAt).toHaveLength(reopened?.reopens ?? -1);
  });

  it('status paths: done, reopened twice, in progress, to do', () => {
    expect(statusPath({ finalStatus: 'done', reopens: 0 })).toEqual(['done']);
    expect(statusPath({ finalStatus: 'done', reopens: 2 })).toEqual(['done', 'new', 'done', 'new', 'done']);
    expect(statusPath({ finalStatus: 'active', reopens: 0 })).toEqual(['indeterminate']);
    expect(statusPath({ finalStatus: 'todo', reopens: 0 })).toEqual([]);
  });

  it('is deterministic', () => {
    expect(JSON.stringify(buildSeedPlan(file, { anchor, utcOffsetMinutes: 0 }))).toBe(JSON.stringify(plan));
  });
});

describe('estimate intervals', () => {
  // the engine's estimate rule over the packed intervals must give back the bundled slices, per issue and day
  for (const offset of [0, 120, -300, 540]) {
    it(`reproduce the bundled estimate hours at UTC${offset >= 0 ? '+' : ''}${offset / 60}`, () => {
      const packed = packIntervals(file, anchor, offset);
      const intervals = [...packed.entries()].flatMap(([issueId, list]) => list.map((i) => ({ issueId, assigneeId: i.assigneeId, from: i.from, to: i.to })));
      const got = estimateSlices(intervals, { utcOffsetMinutes: offset });
      const dayKey = (iso: string): string => new Date(Date.parse(iso) + offset * 60_000).toISOString().slice(0, 10);
      let checked = 0;
      for (const issue of file.issues.filter((i) => i.source === 'estimate')) {
        const want = new Map<string, number>();
        for (const [d, , seconds] of issue.slices) {
          let day = Math.floor(d);
          const dow = ((day % 7) + 7) % 7;
          if (dow >= 5) day -= dow - 4;
          const k = new Date(Date.parse(anchor) + day * 86_400_000).toISOString().slice(0, 10);
          want.set(k, (want.get(k) ?? 0) + seconds);
        }
        const have = new Map<string, number>();
        for (const s of got[issue.id] ?? []) have.set(dayKey(s.started), (have.get(dayKey(s.started)) ?? 0) + s.seconds);
        expect(Object.fromEntries(have), issue.key).toEqual(Object.fromEntries(want));
        checked++;
      }
      expect(checked).toBe(127);
    });
  }
});
