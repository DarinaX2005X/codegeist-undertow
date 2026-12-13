// Small pure helpers shared by the engine: dates, hashing, seeded PRNG, statistics, formatting, tokenizer.
// No clock and no Math.random anywhere in the engine: time comes in as `now`, randomness from mulberry32(seed).

export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const WEEK = 7 * DAY;

export type EngineErrorCode = 'INVALID_INPUT' | 'AREA_NOT_FOUND' | 'NO_CASE_POSSIBLE';

/** Thrown for input the caller must correct; the resolver maps `code` to its ErrorCode. */
export class EngineError extends Error {
  constructor(
    public readonly code: EngineErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'EngineError';
  }
}

export function toMs(iso: string): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new EngineError('INVALID_INPUT', `Not a date: ${iso}`);
  return t;
}

export function toIso(t: number): string {
  return new Date(t).toISOString();
}

export function toDateOnly(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

export function startOfUtcDay(t: number): number {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Monday 00:00 UTC of the week that contains t. */
export function mondayOf(t: number): number {
  const day = new Date(t).getUTCDay(); // 0 = Sunday
  return startOfUtcDay(t) - ((day + 6) % 7) * DAY;
}

/** The first Monday 00:00 UTC at or after t. */
export function mondayOnOrAfter(t: number): number {
  const m = mondayOf(t);
  return m === t ? m : m + WEEK;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "12 Mar 2026" (UTC). */
export function fmtDate(t: number, withYear = true): string {
  const d = new Date(t);
  const base = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withYear ? `${base} ${d.getUTCFullYear()}` : base;
}

// ---------- hashing and seeded randomness ----------

/** FNV-1a, 32 bit. */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function hashHex(s: string): string {
  // two independent 32-bit hashes give 16 hex chars, enough for a config fingerprint
  return hash32(s).toString(16).padStart(8, '0') + hash32(`undertow:${s}`).toString(16).padStart(8, '0');
}

/** mulberry32: the same generator the P8 simulation used. Returns floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Canonical JSON: object keys sorted, so a hash of it does not depend on key order. */
export function canonicalJson(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

// ---------- statistics ----------

export function sum(a: readonly number[]): number {
  let s = 0;
  for (const x of a) s += x;
  return s;
}

export function mean(a: readonly number[]): number {
  return a.length ? sum(a) / a.length : 0;
}

export function median(a: readonly number[]): number {
  if (!a.length) return 0;
  const b = [...a].sort((x, y) => x - y);
  const m = b.length >> 1;
  return b.length % 2 ? at(b, m) : (at(b, m - 1) + at(b, m)) / 2;
}

/** Index into an array known to be long enough (keeps noUncheckedIndexedAccess honest without `!` everywhere). */
export function at(a: readonly number[], i: number): number {
  const v = a[i];
  if (v === undefined) throw new Error(`index ${i} out of range ${a.length}`);
  return v;
}

/** Linear-interpolated quantile (type 7), q in [0, 1]. */
export function quantile(a: readonly number[], q: number): number {
  if (!a.length) return 0;
  const b = [...a].sort((x, y) => x - y);
  const pos = (b.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return at(b, lo) + (at(b, hi) - at(b, lo)) * (pos - lo);
}

export function round(x: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(x * f + (x >= 0 ? 1e-9 : -1e-9)) / f;
  return Object.is(r, -0) ? 0 : r;
}

export const round1 = (x: number): number => round(x, 1);

// ---------- formatting for reasons and sentences ----------

function group(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** "14 h", "14.5 h", "1,240 h". */
export function fmtHours(h: number): string {
  const r = round1(h);
  const whole = Math.trunc(r);
  const frac = Math.round(Math.abs(r - whole) * 10);
  return `${r < 0 && whole === 0 ? '-' : ''}${group(whole)}${frac ? `.${frac}` : ''} h`;
}

export function fmtPct(share: number): string {
  return `${Math.round(share * 100)}%`;
}

export function fmtP(p: number): string {
  if (p < 0.001) return 'p < 0.001';
  return `p = ${p < 0.01 ? p.toFixed(3) : p.toFixed(2)}`;
}

/** "14 h", "half of 14 h", "a third of 14 h", "1/4 of 14 h". */
export function weightPhrase(weight: number, hours: number): string {
  const h = fmtHours(hours);
  return weight >= 0.9999 ? h : `${fraction(weight)} of ${h}`;
}

/** "half", "a third", "1/4". */
export function fraction(weight: number): string {
  const n = Math.round(1 / weight);
  if (n === 2) return 'half';
  if (n === 3) return 'a third';
  return `1/${n}`;
}

// ---------- tokenizer shared by clusters and similar issues ----------

const STOPWORDS = new Set(
  (
    'a an and are as at be been being but by can cannot could did do does doing done for from had has have how if in into is it its ' +
    'of on onto or our out over per so than that the their them then there these they this those to too under up upon via was we ' +
    'were what when where which while who why will with within without would you your not no nor all any some only also again still ' +
    'after before during between about above below just more most less very much many each every other such same own off once ' +
    // generic words in issue titles that say nothing about where the problem is
    'fix fixed fixes fixing bug bugs error errors issue issues problem problems fail fails failed failing failure failures broken ' +
    'wrong incorrect incorrectly correctly properly crash crashes crashed doesnt dont cant wont isnt arent didnt shouldnt cannot ' +
    'sometimes intermittent intermittently random randomly unexpected unexpectedly occasionally always never should must ' +
    'investigate investigation check checking update updated add added make makes made use used using new old work works working ' +
    'happen happens happened returns returned return show shows shown showing get gets getting set sets ' +
    'once twice thrice time times now today yesterday sometime first last next one two three several multiple'
  ).split(/\s+/),
);

/** Lowercase word tokens, stopwords and generic words removed, plurals folded ("refunds" -> "refund"), sorted unique. */
export function tokenize(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || /^\p{N}+$/u.test(raw)) continue;
    let t = raw;
    if (t.length > 4 && t.endsWith('s') && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
    if (STOPWORDS.has(t) || STOPWORDS.has(raw)) continue;
    out.add(t);
  }
  return [...out].sort();
}

/** Tokens in the order they first appear (used to phrase a story title naturally). */
export function tokenOrder(text: string): string[] {
  const seen: string[] = [];
  for (const raw of text.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u)) {
    let t = raw;
    if (t.length > 4 && t.endsWith('s') && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
    if (!seen.includes(t)) seen.push(t);
  }
  return seen;
}

/** Deterministic string compare (code points, not locale). */
export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Issue keys in natural order: PAY-9 before PAY-10. */
export function cmpKey(a: string, b: string): number {
  const ma = /^(.*?)-(\d+)$/.exec(a);
  const mb = /^(.*?)-(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) return Number(ma[2]) - Number(mb[2]);
  return cmp(a, b);
}

/** Reads the canary switch at call time; the engine never needs node types for it. */
export function breakMode(): string | undefined {
  const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
  return g.process?.env?.UNDERTOW_BREAK;
}
