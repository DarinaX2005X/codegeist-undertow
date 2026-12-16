import { EXAMPLE_AS_OF } from '../../../src/sample/clock';
// Local harness for Vite dev outside Jira: answers getIssueContext by running the real engine and the real warn rule on
// the bundled sample, so the panel is opened and shot on localhost with real numbers. Never in the production build.
//
// Force a state with ?state=<name> (and ?issue=<KEY> to pick the issue; the area comes from the sample):
//   warn (default)   a Payments bug: the costly area, with similar past bugs
//   quiet            a Reporting issue: a typical area
//   runner-up        a Search issue: second costliest by hours, but its share is close to typical
//   feature          a Payments feature story: the warning without bug-like past issues
//   no-similar       a Payments issue that reads like no past bug
//   sample           the same warning on the Quayside sample that lives in the project TIDE
//   forbidden        the viewer cannot open the projects the numbers cover
//   not-synced       Undertow has not read the site yet (NOT_SYNCED)
//   no-area          the issue has no area in the analysed data
//   loading | error  the call hangs | fails
import type { ApiResponse } from '@contract';
import { computeMap, similarIssues } from '../../../src/engine';
import type { AreaResult, IssueFact } from '../../../src/engine';
import { anchorOf, loadSample, sampleSettings } from '../../../src/sample';
import { standing } from '../../../src/issue';
import type { PanelView } from './view';

const now = EXAMPLE_AS_OF;
const settings = sampleSettings();
const facts: IssueFact[] = loadSample(anchorOf(now));
const map = computeMap(facts, settings, 'last-90d', now);

const param = (k: string) => new URLSearchParams(window.location.search).get(k);
export const forcedState = () => param('state') || 'warn';

const DEFAULT_ISSUE: Record<string, string> = {
  warn: 'PAY-357',
  sample: 'PAY-357',
  quiet: 'RPT-125',
  'runner-up': 'SRCH-',
  feature: 'PAY-326',
  'no-similar': 'PAY-324',
};
export function issueKey(): string {
  const q = param('issue');
  if (q) return q;
  const d = DEFAULT_ISSUE[forcedState()];
  if (d === 'SRCH-') return facts.find((f) => f.areas[0] === 'search' && f.kind === 'bug')?.key ?? 'SRCH-1';
  return d ?? 'PAY-357';
}

const bare = <T extends { receipts: unknown[] }>(m: T): T => ({ ...m, receipts: [] });
function withoutReceipts(a: AreaResult): AreaResult {
  return {
    ...a,
    leak: bare(a.leak),
    invested: bare(a.invested),
    unplanned: { bugs: bare(a.unplanned.bugs), incidents: bare(a.unplanned.incidents), reopened: bare(a.unplanned.reopened), total: bare(a.unplanned.total) },
    featureTax: { ...a.featureTax, excess: bare(a.featureTax.excess) },
  };
}

const fail = (code: Extract<ApiResponse<unknown>, { ok: false }>['error']['code'], message: string, retryable = false): ApiResponse<PanelView> => ({
  ok: false,
  error: { code, message, retryable },
});

export async function answer(key: string): Promise<ApiResponse<PanelView>> {
  const s = forcedState();
  if (s === 'loading') return new Promise(() => undefined);
  await new Promise((r) => setTimeout(r, 120));
  if (s === 'error') return fail('INTERNAL', 'Something went wrong on Undertow’s side. Try again.', true);
  if (s === 'forbidden') return fail('FORBIDDEN', 'You cannot open PAY, so Undertow shows nothing about PAY-357.');
  if (s === 'not-synced') return fail('NOT_SYNCED', 'Undertow is reading your Jira for the first time.', true);
  const dataset = s === 'sample' ? 'sample' : 'site';
  const fact = facts.find((f) => f.key === key);
  const areaId = fact?.areas[0];
  const area = s === 'no-area' ? undefined : map.areas.find((a) => a.area.id === areaId);
  if (!fact || !area) return { ok: true, data: { dataset, rank: 0, similar: [], warn: false } };
  const st = standing(map.areas, area.area.id);
  const similar = s === 'no-similar' ? [] : similarIssues(fact.summary, facts, area.area.id, 3, { settings, excludeKey: key });
  return {
    ok: true,
    data: {
      dataset,
      area: withoutReceipts(area),
      rank: st.rank,
      similar,
      warn: st.warn,
      areaCount: st.areaCount,
      typicalLeakShare: st.typicalLeakShare,
      typicalLeakHours: st.typicalLeakHours,
      period: { key: map.period.key, label: map.period.label },
      issueKind: fact.kind,
    },
  };
}
