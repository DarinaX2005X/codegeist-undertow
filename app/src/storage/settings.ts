// Settings in KVS with an optimistic version: a save names the version it was based on and loses to a newer one.
import { isPeriodKey } from '../engine/period';
import type { PeriodKey, Settings } from '../engine/types';
import { DEFAULT_KIND_MAP, normalizeKindMap } from '../jira/kinds';
import { KV, type Kv } from './kvs';

export type SettingsPatch = Partial<Omit<Settings, 'version'>>;

export function defaultSettings(): Settings {
  return {
    version: 1,
    projectKeys: [],
    lookbackDays: 365,
    areaSource: 'auto',
    kindMap: normalizeKindMap(DEFAULT_KIND_MAP),
    defaultPeriod: 'last-90d',
    afterWindowWeeks: 6,
  };
}

/** What is stored may be older than the code: fill every field the current Settings has. */
export function completeSettings(stored: Partial<Settings> | undefined): Settings {
  const d = defaultSettings();
  if (!stored) return d;
  return { ...d, ...stored, kindMap: normalizeKindMap(stored.kindMap), version: Number(stored.version) || d.version };
}

export async function loadSettings(kv: Kv): Promise<Settings> {
  return completeSettings(await kv.get<Settings>(KV.settings));
}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const AREA_SOURCES = new Set(['auto', 'component', 'epic', 'label']);

export type PatchCheck = { ok: true; patch: SettingsPatch; clear: (keyof Settings)[] } | { ok: false; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : undefined);

/** Checks and cleans a patch from the UI. Unknown fields are dropped; `null` clears an optional field. */
export function checkPatch(input: unknown): PatchCheck {
  if (!isObj(input)) return { ok: false, message: 'The settings to save are missing.' };
  const patch: SettingsPatch = {};
  const clear: (keyof Settings)[] = [];
  const bad = (m: string): PatchCheck => ({ ok: false, message: m });

  if ('projectKeys' in input) {
    if (!Array.isArray(input.projectKeys)) return bad('Projects must be a list of project keys.');
    const keys = [...new Set(input.projectKeys.map((k) => String(k).trim().toUpperCase()))];
    if (keys.length > 20) return bad('Pick at most 20 projects.');
    const wrong = keys.find((k) => !PROJECT_KEY.test(k));
    if (wrong) return bad(`“${wrong}” is not a Jira project key.`);
    patch.projectKeys = keys;
  }
  if ('lookbackDays' in input) {
    const n = Number(input.lookbackDays);
    if (!Number.isInteger(n) || n < 30 || n > 3650) return bad('Look back between 30 days and 10 years (3,650 days).');
    patch.lookbackDays = n;
  }
  if ('areaSource' in input) {
    if (typeof input.areaSource !== 'string' || !AREA_SOURCES.has(input.areaSource)) return bad('Areas can come from components, epics, labels or automatically.');
    patch.areaSource = input.areaSource as Settings['areaSource'];
  }
  if ('labelPrefix' in input) {
    if (input.labelPrefix === null || input.labelPrefix === '') clear.push('labelPrefix');
    else {
      const p = str(input.labelPrefix, 40);
      if (!p) return bad('The label prefix is too long (40 characters at most).');
      patch.labelPrefix = p;
    }
  }
  if ('areaLabels' in input) {
    if (input.areaLabels === null) clear.push('areaLabels');
    else if (!Array.isArray(input.areaLabels) || input.areaLabels.length > 50) return bad('Tick at most 50 area labels.');
    else patch.areaLabels = [...new Set(input.areaLabels.map((l) => String(l).trim()).filter((l) => l && l.length <= 80))];
  }
  if ('kindMap' in input) {
    if (!isObj(input.kindMap)) return bad('The issue kinds are not in the expected form.');
    const km = input.kindMap as Partial<Settings['kindMap']>;
    for (const v of Object.values(km)) {
      if (!isObj(v) || !Array.isArray(v.types) || !Array.isArray(v.labels) || v.types.length > 40 || v.labels.length > 40) return bad('Each issue kind takes a list of types and a list of labels (40 at most).');
    }
    patch.kindMap = normalizeKindMap(km);
  }
  if ('hourlyRate' in input) {
    if (input.hourlyRate === null || input.hourlyRate === 0 || input.hourlyRate === '') clear.push('hourlyRate');
    else {
      const n = Number(input.hourlyRate);
      if (!Number.isFinite(n) || n < 0 || n > 100_000) return bad('The hourly rate must be a number between 0 and 100,000.');
      patch.hourlyRate = Math.round(n * 100) / 100;
    }
  }
  if ('currency' in input) {
    if (input.currency === null || input.currency === '') clear.push('currency');
    else if (typeof input.currency !== 'string' || !/^[A-Za-z]{3}$/.test(input.currency.trim())) return bad('The currency is a three-letter code such as USD or EUR.');
    else patch.currency = input.currency.trim().toUpperCase();
  }
  if ('defaultPeriod' in input) {
    if (typeof input.defaultPeriod !== 'string' || !isPeriodKey(input.defaultPeriod)) return bad('That period is not one Undertow knows.');
    patch.defaultPeriod = input.defaultPeriod as PeriodKey;
  }
  if ('afterWindowWeeks' in input) {
    const n = Number(input.afterWindowWeeks);
    if (!Number.isInteger(n) || n < 4 || n > 12) return bad('Check the result after 4 to 12 weeks.');
    patch.afterWindowWeeks = n;
  }
  for (const f of ['confluenceSpaceId', 'epicProjectKey', 'sampleProjectKey'] as const) {
    if (!(f in input)) continue;
    if (input[f] === null || input[f] === '') clear.push(f);
    else {
      const v = str(input[f], 40);
      if (!v) return bad('One of the values is too long or empty.');
      if (f !== 'confluenceSpaceId' && !PROJECT_KEY.test(v.toUpperCase())) return bad(`“${v}” is not a Jira project key.`);
      patch[f] = f === 'confluenceSpaceId' ? v : v.toUpperCase();
    }
  }
  return { ok: true, patch, clear };
}

/** Fields whose change means the synced facts are out of date (everything else only changes how facts are read). */
export const FACT_FIELDS: (keyof Settings)[] = ['projectKeys', 'lookbackDays', 'kindMap'];

export type SaveResult = { ok: true; settings: Settings; factsChanged: boolean } | { ok: false; current: Settings };

export async function saveSettings(kv: Kv, check: Extract<PatchCheck, { ok: true }>, expectedVersion: number, ownerAccountId?: string): Promise<SaveResult> {
  const current = await loadSettings(kv);
  if (current.version !== expectedVersion) return { ok: false, current };
  const next: Settings = { ...current, ...check.patch };
  for (const f of check.clear) delete (next as unknown as Record<string, unknown>)[f];
  // the person who sets the scope owns the weekly job's reads (offline impersonation needs a real account)
  if (ownerAccountId && (check.patch.projectKeys || !next.ownerAccountId)) next.ownerAccountId = ownerAccountId;
  next.version = current.version + 1;
  const factsChanged = FACT_FIELDS.some((f) => JSON.stringify(next[f]) !== JSON.stringify(current[f]));
  await kv.set(KV.settings, next);
  return { ok: true, settings: next, factsChanged };
}
