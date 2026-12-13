// The SQL port: two calls, bound parameters, one statement per call (Forge SQL's rule). Production uses Forge SQL;
// tests bind the same statements to an in-memory database, so the real queries run in unit tests.
import { sql } from '@forge/sql';

export interface SqlPort {
  select<T = Record<string, unknown>>(query: string, params?: readonly unknown[]): Promise<T[]>;
  /** Returns the number of rows the statement changed. */
  exec(query: string, params?: readonly unknown[]): Promise<number>;
}

export function forgeSql(): SqlPort {
  return {
    async select<T>(query: string, params: readonly unknown[] = []): Promise<T[]> {
      const r = await sql.prepare<T>(query).bindParams(...params).execute();
      return (r.rows ?? []) as unknown as T[];
    },
    async exec(query: string, params: readonly unknown[] = []): Promise<number> {
      const r = await sql.prepare<{ affectedRows: number }>(query).bindParams(...params).execute();
      const rows = r.rows as unknown as { affectedRows?: number } | undefined;
      return typeof rows?.affectedRows === 'number' ? rows.affectedRows : 0;
    },
  };
}

export function placeholders(n: number): string {
  return Array.from({ length: n }, () => '?').join(',');
}

export function tuples(rows: number, columns: number): string {
  const one = `(${placeholders(columns)})`;
  return Array.from({ length: rows }, () => one).join(',');
}

export function chunk<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** ISO 8601 -> "YYYY-MM-DD HH:MM:SS" (UTC), the form DATETIME columns take. */
export function toDb(iso: string): string {
  return new Date(iso).toISOString().slice(0, 19).replace('T', ' ');
}

/** DATETIME or DATE as returned by the driver (a string in either form, or a Date) -> ISO 8601 UTC. */
export function fromDb(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  const s = String(v);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00.000Z`;
  const iso = s.includes('T') ? s : s.replace(' ', 'T');
  return new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`).toISOString();
}

/** JSON columns come back as parsed values or as text, depending on the driver. */
export function fromJson<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

export const asBool = (v: unknown): boolean => v === true || v === 1 || v === '1' || v === 'true';
