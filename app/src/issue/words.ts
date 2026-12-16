// Words and small derivations shared by the issue panel and the case macro. Pure, no Forge or React imports.
import type { ReworkCase, Verdict } from '../engine/types';

export const r1 = (n: number) => Math.round(n * 10) / 10;

/** Hours as people write them: 301, 14.5, 0.3. */
export function hours(n: number): string {
  const v = r1(n);
  return Number.isInteger(v) ? v.toLocaleString('en-US') : v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
export const pct = (share: number) => `${Math.round(share * 100)}%`;
export const times = (n: number) => `${n.toFixed(1)}×`;

export function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

/** The collapsed lozenge of the issue panel: what the area lost, in a few words. */
export function lozengeLabel(areaName: string, leakHours: number, max = 26): string {
  const tail = ` lost ${Math.round(leakHours)} h`;
  const name = areaName.length + tail.length > max ? `${areaName.slice(0, Math.max(3, max - tail.length - 1)).trimEnd()}…` : areaName;
  return `${name}${tail}`;
}

export interface SimilarWords {
  score?: number;
  words: string[];
}
/** `Similar wording (0.31): refund, webhook` from the engine's receipt reason. */
export function similarWords(reason: string): SimilarWords {
  const m = /^Similar wording \(([\d.]+)\):\s*(.*)$/.exec(reason);
  if (!m) return { words: [] };
  return { score: Number(m[1]), words: (m[2] ?? '').split(',').map((w) => w.trim()).filter(Boolean).slice(0, 4) };
}

/* ---------- the verdict in words ---------- */

export type VerdictState = Verdict['state'];

export function verdictHeadline(state: VerdictState, area: string, weeksAfter: number, windowWeeks: number): string {
  switch (state) {
    case 'waiting':
      return `Waiting for the ${area} rework to finish`;
    case 'measuring':
      return `Measuring the ${area} rework, week ${weeksAfter} of ${windowWeeks}`;
    case 'paid_off':
      return `The ${area} rework is paying off`;
    case 'not_clear':
      return `Not clear yet whether the ${area} rework paid off`;
    case 'no_improvement':
      return `The ${area} rework has not paid off yet`;
  }
}

export interface SentenceParts {
  /** The verdict's reading sentence without the caveat and the savings sentence. */
  main: string;
  /** "Hours worked in X changed by N% since the rework, so this comparison is less reliable." */
  caveat?: string;
}

/** The engine's sentence, split so the caveat and the savings (shown as figures) have their own places. */
export function splitSentence(sentence: string): SentenceParts {
  let s = sentence.trim();
  s = s.replace(/\s*(Saved so far: .*|Nothing saved so far\.)\s*$/, '');
  // the headline already says the week; the first sentence of a measuring verdict only repeats it
  s = s.replace(/^Measuring: week \d+ of \d+ after the rework in .*?\.\s*/, '');
  const m = /\s*(Hours worked in .+? so this comparison is less reliable\.)/.exec(s);
  if (!m) return { main: s };
  const main = (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim();
  return { main, caveat: m[1] ?? '' };
}

const MONDAY = (ms: number) => {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return day === 0 ? start : start + (7 - day) * 86_400_000;
};

/** The Monday the after-window closes: the first full Monday-week after the rework plus the window. */
export function windowEnd(reworkDoneAt: string, windowWeeks: number): string {
  return new Date(MONDAY(Date.parse(reworkDoneAt)) + windowWeeks * 7 * 86_400_000).toISOString();
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function day(iso: string): string {
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
export function dayYear(iso: string): string {
  return `${day(iso)}, ${new Date(iso).getUTCFullYear()}`;
}

/** Leak share of each baseline week, 0..1; weeks with no hours are left out. */
export function baselineShares(c: Pick<ReworkCase, 'baseline'>): { weekStart: string; share: number; leak: number }[] {
  return c.baseline.weeks.filter((w) => w.all > 0).map((w) => ({ weekStart: w.weekStart, share: w.leak / w.all, leak: w.leak }));
}

/** Which failure to show for a case that did not finish building. */
export function buildProblem(c: { buildError?: string; pageError?: string; state: ReworkCase['state'] }): string | undefined {
  if (c.state === 'failed') return c.buildError ?? c.pageError ?? 'The case could not be built.';
  return c.buildError ?? c.pageError;
}

/** The case id the macro was placed with: the macro's config, however the host names it. */
export function caseIdFromContext(ext: unknown): string | undefined {
  const o = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});
  const e = o(ext);
  const cands = [o(e.config).caseId, o(o(e.macro).config).caseId, o(e.guestParams).caseId, o(o(e.parameters).guestParams).caseId];
  for (const c of cands) if (typeof c === 'string' && c.trim()) return c.trim();
  return undefined;
}
