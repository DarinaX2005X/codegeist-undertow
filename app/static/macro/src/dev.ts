import { EXAMPLE_AS_OF } from '../../../src/sample/clock';
// Local harness for Vite dev outside Confluence: answers getCase with real engine verdicts on the bundled sample's
// two past cases, plus variants made by feeding the same engine other weeks. Never in the production build.
//
// Force a state with ?state=<name>:
//   paid-off (default)   Checkout, after the window, the leak fell
//   not-clear            Notifications, after the window, too noisy to say
//   waiting              the epic is not done yet
//   measuring            three weeks into the after-window
//   no-improvement       the window is over and the leak did not fall
//   activity             the leak fell, but the hours worked in the area changed by half: less reliable
//   building             the case is still being built (stories created, no page yet)
//   failed               the build stopped with a reason
//   deleted              the case no longer exists
//   forbidden            the viewer cannot open the projects the case covers
//   no-config            the macro was placed without a case id
//   loading | error      the call hangs | fails
import type { ApiResponse } from '@contract';
import { verdict, verdictFor } from '../../../src/engine';
import type { IssueFact, ReworkCase, WeeklyPoint } from '../../../src/engine';
import { anchorOf, loadSample, loadSampleCases, sampleSettings } from '../../../src/sample';

const now = EXAMPLE_AS_OF;
const anchor = anchorOf(now);
const settings = sampleSettings();
const facts: IssueFact[] = loadSample(anchor);
const param = (k: string) => new URLSearchParams(window.location.search).get(k);
export const forcedState = () => param('state') || 'paid-off';
export const caseIdOf = (): string | undefined => (forcedState() === 'no-config' ? undefined : param('caseId') || 'dev-case');

const DAY = 86_400_000;
type Row = ReworkCase & { reworkDoneAt?: string; actualCostHours?: number };

const samples = loadSampleCases(anchor).map((c) => ({ ...c, verdict: verdictFor(c, facts, settings, now) }));
const paid = samples.find((c) => c.verdict.state === 'paid_off') ?? samples[0]!;
const notClear = samples.find((c) => c.verdict.state === 'not_clear') ?? samples[1] ?? paid;

function mondayAfter(ms: number): number {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7;
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day === 0 ? start : start + (7 - day) * DAY;
}

/** The engine's own verdict for a case whose weeks after the rework are given as multiples of the baseline. */
function made(base: Row, doneDaysAgo: number | null, shareFactor: number, allFactor: number, extra: Partial<Row> = {}): Row {
  const weeks = base.baseline.weeks.filter((w) => w.all > 0);
  const meanAll = weeks.reduce((t, w) => t + w.all, 0) / weeks.length;
  const pooled = weeks.reduce((t, w) => t + w.leak, 0) / weeks.reduce((t, w) => t + w.all, 0);
  const reworkDoneAt = doneDaysAgo === null ? undefined : new Date(Date.parse(now) - doneDaysAgo * DAY).toISOString();
  const row: Row = { ...base, ...(reworkDoneAt ? { reworkDoneAt } : { reworkDoneAt: undefined }), ...extra };
  const after: WeeklyPoint[] = [];
  if (reworkDoneAt) {
    let t = mondayAfter(Date.parse(reworkDoneAt));
    let i = 0;
    while (t + 7 * DAY <= Date.parse(now)) {
      const all = meanAll * allFactor * (1 + 0.06 * Math.sin(i * 2.1));
      const leak = all * pooled * shareFactor * (1 + 0.18 * Math.cos(i * 1.7));
      after.push({ weekStart: new Date(t).toISOString().slice(0, 10), leak, unplanned: leak, all, featuresDone: 0 });
      t += 7 * DAY;
      i++;
    }
  }
  return { ...row, verdict: verdict(row, after, now) };
}

function variant(state: string): Row | null {
  switch (state) {
    case 'paid-off':
      return paid;
    case 'not-clear':
      return notClear;
    case 'waiting':
      return made({ ...paid }, null, 1, 1);
    case 'measuring':
      return made({ ...paid }, 24, 0.55, 1);
    case 'no-improvement':
      return made({ ...paid }, 80, 1.15, 1);
    case 'activity':
      return made({ ...paid }, 80, 0.6, 2.1);
    case 'building':
      return { ...made({ ...paid }, null, 1, 1), state: 'stories_created', pageId: undefined, pageUrl: undefined };
    case 'failed':
      return { ...made({ ...paid }, null, 1, 1), state: 'failed', buildError: 'Confluence is not connected to Undertow, so the page was not created. The epic and its stories exist.' };
    default:
      return null;
  }
}

const fail = (code: Extract<ApiResponse<unknown>, { ok: false }>['error']['code'], message: string, retryable = false): ApiResponse<ReworkCase> => ({ ok: false, error: { code, message, retryable } });

export async function answer(_caseId: string): Promise<ApiResponse<ReworkCase>> {
  const s = forcedState();
  if (s === 'loading') return new Promise(() => undefined);
  await new Promise((r) => setTimeout(r, 120));
  if (s === 'error') return fail('INTERNAL', 'Something went wrong on Undertow’s side. Try again.', true);
  if (s === 'deleted') return fail('INVALID_INPUT', 'That case does not exist, or it was removed.');
  if (s === 'forbidden') return fail('FORBIDDEN', 'This case covers projects you cannot open.');
  const row = variant(s);
  return row ? { ok: true, data: row } : fail('INVALID_INPUT', 'That case does not exist, or it was removed.');
}
