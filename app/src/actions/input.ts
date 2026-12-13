// Inputs of the actions are untrusted: Rovo fills them from a chat and an outside AI fills them from anywhere.
// Everything is parsed here, once, into a value or a readable message. Nothing from an input reaches SQL or Jira
// unparsed, and identity never comes from an input.
import type { Area, PeriodKey } from '../engine/types';
import { NO_AREA, slug } from '../engine/attribution';
import { periodBounds } from '../engine/period';
import { DAY, toDateOnly } from '../engine/util';

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };
const good = <T>(value: T): Parsed<T> => ({ ok: true, value });
const bad = <T>(message: string): Parsed<T> => ({ ok: false, message });

/** Printable echo of an untrusted value for a message: short, no control characters, no markup. */
export function echo(v: unknown, max = 40): string {
  const s = String(v ?? '').replace(/[^\p{L}\p{N} _:.,\-/]/gu, ' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}...` : s;
}

/** A required or optional string: trimmed, control characters removed, whitespace collapsed, length-checked (never cut). */
export function text(v: unknown, field: string, max: number, required: boolean): Parsed<string | undefined> {
  if (v === undefined || v === null || v === '') return required ? bad(`${field} is required.`) : good(undefined);
  if (typeof v !== 'string') return bad(`${field} must be text.`);
  const s = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return required ? bad(`${field} is required.`) : good(undefined);
  if (s.length > max) return bad(`${field} is ${s.length} characters long; the limit is ${max}. Shorten it and try again.`);
  return good(s);
}

/** A finite number, or a string that is exactly one. */
export function num(v: unknown, field: string, required: boolean): Parsed<number | undefined> {
  if (v === undefined || v === null || v === '') return required ? bad(`${field} is required.`) : good(undefined);
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*-?\d+([.,]\d+)?\s*$/.test(v) ? Number(v.replace(',', '.')) : Number.NaN;
  if (!Number.isFinite(n)) return bad(`${field} must be a number.`);
  return good(n);
}

const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]{1,19}-\d{1,9}$/;

export function issueKey(v: unknown): Parsed<string | undefined> {
  const t = text(v, 'The issue key', 40, false);
  if (!t.ok || t.value === undefined) return t;
  if (!ISSUE_KEY.test(t.value)) return bad(`"${echo(t.value)}" is not a Jira issue key. A key looks like PAY-412.`);
  return good(t.value.toUpperCase());
}

export function caseId(v: unknown): Parsed<string | undefined> {
  const t = text(v, 'The case id', 80, false);
  if (!t.ok || t.value === undefined) return t;
  if (!/^[A-Za-z0-9_-]{3,80}$/.test(t.value)) return bad(`"${echo(t.value)}" is not an Undertow case id.`);
  return good(t.value);
}

// ---------- periods ----------

const PERIOD_HELP = 'Use last-30d, last-90d, last-180d, a quarter like 2026-Q3, "last quarter", "last month" or custom:2026-01-01_2026-03-31.';

export function period(v: unknown, fallback: PeriodKey, now: string): Parsed<PeriodKey> {
  const t = text(v, 'The period', 60, false);
  if (!t.ok) return bad(t.message);
  if (t.value === undefined) return good(fallback);
  const s = t.value.toLowerCase().replace(/[_]/g, '-');
  const unknown = (): Parsed<PeriodKey> => bad(`I do not know the period "${echo(t.value)}". ${PERIOD_HELP}`);
  let m = /^(?:last[ -]?)?(30|90|180)[ -]?(?:d|days?)?$/.exec(s);
  if (m) return good(`last-${m[1]}d` as PeriodKey);
  m = /^(?:q:)?(\d{4})[ -]?q([1-4])$/.exec(s);
  if (m) return good(`q:${m[1]}-Q${m[2]}` as PeriodKey);
  m = /^q([1-4])[ -]?(\d{4})$/.exec(s);
  if (m) return good(`q:${m[2]}-Q${m[1]}` as PeriodKey);
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const q = Math.floor(d.getUTCMonth() / 3) + 1;
  if (/^(this|current)[ -]quarter$/.test(s)) return good(`q:${y}-Q${q}` as PeriodKey);
  if (/^(last|previous)[ -]quarter$/.test(s)) return good((q === 1 ? `q:${y - 1}-Q4` : `q:${y}-Q${q - 1}`) as PeriodKey);
  if (/^(last|previous)[ -]month$/.test(s)) {
    const from = Date.UTC(y, d.getUTCMonth() - 1, 1);
    const to = Date.UTC(y, d.getUTCMonth(), 1) - DAY;
    return good(`custom:${toDateOnly(from)}_${toDateOnly(to)}` as PeriodKey);
  }
  if (s.startsWith('custom:')) {
    try {
      return good(periodBounds(t.value.replace(/^custom:/i, 'custom:'), now).key);
    } catch (e) {
      return bad(e instanceof Error ? e.message : `Not a valid custom period. ${PERIOD_HELP}`);
    }
  }
  return unknown();
}

/** The period of the same length that ends where this one starts, as a custom key; undefined when it would be too long. */
export function previousPeriod(key: PeriodKey, now: string): PeriodKey | undefined {
  const b = periodBounds(key, now);
  const len = b.toMs - b.fromMs;
  const from = b.fromMs - len;
  if (len > 3 * 366 * DAY) return undefined;
  return `custom:${toDateOnly(from)}_${toDateOnly(b.fromMs - DAY)}` as PeriodKey;
}

export function previousPhrase(key: PeriodKey): string {
  if (key.startsWith('last-')) return `the ${key.slice(5, -1)} days before`;
  if (key.startsWith('q:')) return 'the quarter before';
  return 'the period before';
}

// ---------- areas ----------

export type AreaMatch = { kind: 'one'; area: Area } | { kind: 'many'; candidates: Area[] } | { kind: 'none' };

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The area a person meant, from the areas the data really has: exact id, then name ignoring case, then a prefix of the
 * name or id, then a prefix of one word of the name. More than one match at the first tier that matches is ambiguous.
 * "No area" answers only to its exact id or name, never to a prefix.
 */
export function matchArea(input: string, areas: readonly Area[]): AreaMatch {
  const q = norm(input);
  if (!q) return { kind: 'none' };
  const pickOne = (list: Area[]): AreaMatch => (list.length === 1 && list[0] ? { kind: 'one', area: list[0] } : list.length > 1 ? { kind: 'many', candidates: list } : { kind: 'none' });
  const all = [...areas];
  const tiers: ((a: Area) => boolean)[] = [
    (a) => a.id === q || a.id === input,
    (a) => norm(a.name) === q || a.id === slug(q),
  ];
  for (const t of tiers) {
    const hit = pickOne(all.filter(t));
    if (hit.kind !== 'none') return hit;
  }
  const real = all.filter((a) => a.id !== NO_AREA.id);
  const prefix: ((a: Area) => boolean)[] = [
    (a) => norm(a.name).startsWith(q) || a.id.startsWith(q),
    (a) => norm(a.name).split(' ').some((w) => w.startsWith(q)),
  ];
  for (const t of prefix) {
    const hit = pickOne(real.filter(t));
    if (hit.kind !== 'none') return hit;
  }
  return { kind: 'none' };
}
