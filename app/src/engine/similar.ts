// Similar past bugs (PLAN engine 10): bugs and incidents of the same area ranked by Jaccard overlap of summary
// tokens (the tokenizer clusters use), score at least 0.2, top k, ties by hours.
import type { IssueFact, Receipt, Settings } from './types';
import { resolveAreas } from './attribution';
import { hoursIn } from './items';
import { cmpKey, round, round1, tokenize } from './util';

export const MIN_SIMILARITY = 0.2;

export interface SimilarOptions {
  /** Attribute areas the way the map does; without it, `auto` over components, epics, labels. */
  settings?: Pick<Settings, 'areaSource' | 'labelPrefix' | 'areaLabels'>;
  /** Leave this issue out (the issue being asked about). */
  excludeKey?: string;
}

export function jaccard(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  let inter = 0;
  for (const t of a) if (sb.has(t)) inter++;
  return inter / (a.length + sb.size - inter);
}

/** areaId '' or '*' searches every area. */
export function similarIssues(text: string, facts: readonly IssueFact[], areaId: string, k = 3, opts: SimilarOptions = {}): Receipt[] {
  const q = tokenize(text);
  if (!q.length) return [];
  const r = resolveAreas(facts, opts.settings ?? { areaSource: 'auto' });
  const anyArea = areaId === '' || areaId === '*';
  const excluded = opts.excludeKey ? r.byKey.get(opts.excludeKey) : undefined;
  const scored: { receipt: Receipt; score: number }[] = [];
  for (const item of r.items) {
    if (item.kind !== 'bug' && item.kind !== 'incident') continue;
    if (item === excluded || item.key === opts.excludeKey) continue;
    const att = r.byItem.get(item)?.areas ?? [];
    const here = anyArea ? att[0] : att.find((a) => a.areaId === areaId);
    if (!here) continue;
    const toks = tokenize(item.summary);
    const score = jaccard(q, toks);
    if (score < MIN_SIMILARITY) continue;
    const h = hoursIn(item, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY);
    const weight = anyArea ? 1 : here.weight;
    const shared = toks.filter((t) => q.includes(t));
    scored.push({
      score,
      receipt: {
        issueKey: item.key,
        summary: item.summary,
        kind: item.kind,
        hours: round1(h.h),
        weight: round(weight, 4),
        contribution: round1(weight * h.h),
        hoursSource: h.h > 0 && h.h - h.logged <= 1e-9 ? 'logged' : h.h > 0 ? 'estimate' : item.hoursSource,
        reason: `Similar wording (${round(score, 2)}): ${shared.join(', ')}`,
      },
    });
  }
  scored.sort((a, b) => b.score - a.score || b.receipt.hours - a.receipt.hours || cmpKey(a.receipt.issueKey, b.receipt.issueKey));
  return scored.slice(0, Math.max(0, k)).map((s) => s.receipt);
}
