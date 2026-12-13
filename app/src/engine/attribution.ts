// Area attribution (PLAN engine 1). The source of truth is the raw fields (components, epic, labels, links) read
// under settings; IssueFact.areas is not trusted here, withAreas() fills it for storage.
import type { Area, IssueFact, Settings } from './types';
import { buildItems, isEpic, type Item, type ItemSet } from './items';
import { cmp, fmtPct } from './util';

export const NO_AREA: Area = { id: 'no-area', name: 'No area', source: 'none' };

export type AreaSource = 'component' | 'epic' | 'label';

export interface SourceChoice {
  source: AreaSource;
  /** Share of issues that have an area under this source. */
  coverage: number;
  reason: string;
}

export interface Attribution {
  areaId: string;
  weight: number;
}

export interface ItemAreas {
  item: Item;
  areas: Attribution[];
  /** Set when an incident with no area of its own took the areas of the issues it links to. */
  inheritedFrom?: string[];
  /** Set when an incident's component or label matched an area name. */
  matchedBy?: string;
}

export interface Resolved extends ItemSet {
  choice: SourceChoice;
  areas: Map<string, Area>;
  byItem: Map<Item, ItemAreas>;
}

export function slug(s: string): string {
  const out = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return out || 'area';
}

type Settingsish = Pick<Settings, 'areaSource' | 'labelPrefix' | 'areaLabels'>;

function labelAreas(f: IssueFact, s: Settingsish): string[] {
  const prefix = s.labelPrefix?.trim().toLowerCase();
  if (prefix) {
    return f.labels
      .filter((l) => l.toLowerCase().startsWith(prefix) && l.length > prefix.length)
      .map((l) => l.slice(prefix.length).trim())
      .filter(Boolean);
  }
  const ticked = new Map((s.areaLabels ?? []).map((l) => [l.toLowerCase(), l]));
  if (!ticked.size) return [];
  return f.labels.map((l) => ticked.get(l.toLowerCase())).filter((l): l is string => !!l);
}

/** Area names an issue has of its own under one source (deduplicated by area id). */
function rawAreas(f: IssueFact, source: AreaSource, s: Settingsish, epicNames: Map<string, string>): Area[] {
  let list: Area[];
  if (source === 'component') list = f.components.map((c) => ({ id: slug(c), name: c.trim(), source }));
  else if (source === 'epic') list = f.epicKey ? [{ id: slug(f.epicKey), name: epicNames.get(f.epicKey) ?? f.epicKey, source }] : [];
  else list = labelAreas(f, s).map((l) => ({ id: slug(l), name: l, source }));
  const seen = new Map<string, Area>();
  for (const a of list) if (a.name && !seen.has(a.id)) seen.set(a.id, a);
  return [...seen.values()].sort((a, b) => cmp(a.id, b.id));
}

const SOURCE_WORDS: Record<AreaSource, string> = { component: 'a component', epic: 'a parent epic', label: 'an area label' };

/** `auto`: components if at least half the issues have one, else epics, else labels (when a prefix or ticked labels are set). */
export function chooseAreaSource(facts: readonly IssueFact[], settings: Settingsish): SourceChoice {
  const set = buildItems(facts);
  return chooseFor(set.items, settings, set.epicNames);
}

function chooseFor(items: readonly Item[], s: Settingsish, epicNames: Map<string, string>): SourceChoice {
  const n = items.length;
  const cov = (src: AreaSource): number => (n ? items.filter((i) => rawAreas(i.fact, src, s, epicNames).length > 0).length / n : 0);
  const describe = (src: AreaSource, c: number, why: string): SourceChoice => ({
    source: src,
    coverage: Math.round(c * 1000) / 1000,
    reason: `${why}: ${fmtPct(c)} of issues have ${SOURCE_WORDS[src]}`,
  });
  if (s.areaSource !== 'auto') return describe(s.areaSource, cov(s.areaSource), 'Chosen in settings');
  const comp = cov('component');
  if (comp >= 0.5) return describe('component', comp, 'Areas come from components');
  const epic = cov('epic');
  if (epic >= 0.5) return describe('epic', epic, `Areas come from parent epics (only ${fmtPct(comp)} have a component)`);
  const label = s.labelPrefix || s.areaLabels?.length ? cov('label') : 0;
  if (label > 0 && label >= Math.max(comp, epic)) return describe('label', label, 'Areas come from area labels');
  if (epic > comp) return describe('epic', epic, 'Areas come from parent epics, the best available');
  return describe('component', comp, 'Areas come from components, the best available');
}

/** Resolves every item's areas for a dataset under settings: the one attribution computeMap, planCase and similarIssues share. */
export function resolveAreas(facts: readonly IssueFact[], settings: Settingsish): Resolved {
  const set = buildItems(facts);
  const choice = chooseFor(set.items, settings, set.epicNames);
  const areas = new Map<string, Area>();
  const own = new Map<Item, Area[]>();
  for (const it of set.items) {
    const list = rawAreas(it.fact, choice.source, settings, set.epicNames);
    own.set(it, list);
    for (const a of list) if (!areas.has(a.id)) areas.set(a.id, a);
  }
  const byName = new Map<string, Area>();
  for (const a of areas.values()) if (!byName.has(a.name.toLowerCase())) byName.set(a.name.toLowerCase(), a);

  const byItem = new Map<Item, ItemAreas>();
  for (const it of set.items) {
    let list = own.get(it) ?? [];
    let inheritedFrom: string[] | undefined;
    let matchedBy: string | undefined;
    if (!list.length && it.kind === 'incident') {
      // 1) the areas of the issues the incident links to
      const found = new Map<string, Area>();
      const from: string[] = [];
      for (const k of [...it.fact.linkedKeys].sort(cmp)) {
        const target = set.byKey.get(k);
        if (!target || target === it) continue;
        const ta = own.get(target) ?? [];
        if (ta.length && !from.includes(target.key)) from.push(target.key);
        for (const a of ta) if (!found.has(a.id)) found.set(a.id, a);
      }
      if (found.size) {
        list = [...found.values()].sort((a, b) => cmp(a.id, b.id));
        inheritedFrom = from;
      } else {
        // 2) its components or labels matched to known area names, case-insensitively
        for (const name of [...it.fact.components, ...it.fact.labels]) {
          const a = byName.get(name.trim().toLowerCase());
          if (a && !found.has(a.id)) {
            found.set(a.id, a);
            matchedBy ??= name;
          }
        }
        list = [...found.values()].sort((a, b) => cmp(a.id, b.id));
      }
    }
    const w = list.length ? 1 / list.length : 1;
    byItem.set(it, {
      item: it,
      areas: list.length ? list.map((a) => ({ areaId: a.id, weight: w })) : [{ areaId: NO_AREA.id, weight: 1 }],
      inheritedFrom,
      matchedBy: list.length ? matchedBy : undefined,
    });
  }
  return { ...set, choice, areas, byItem };
}

/**
 * One fact on its own (no dataset context): `auto` takes the first of component, epic, label the fact has.
 * Incidents can only inherit with the dataset, so use resolveAreas for them. No area gives [{ areaId: 'no-area', weight: 1 }].
 */
export function attributeAreas(fact: IssueFact, settings: Settings): Attribution[] {
  if (isEpic(fact)) return [];
  const sources: AreaSource[] = settings.areaSource === 'auto' ? ['component', 'epic', 'label'] : [settings.areaSource];
  for (const src of sources) {
    const list = rawAreas(fact, src, settings, new Map());
    if (list.length) return list.map((a) => ({ areaId: a.id, weight: 1 / list.length }));
  }
  return [{ areaId: NO_AREA.id, weight: 1 }];
}

/** Facts with `areas` filled from the dataset-level attribution (sub-tasks take their parent's). For storage and UI. */
export function withAreas(facts: readonly IssueFact[], settings: Settingsish): IssueFact[] {
  const r = resolveAreas(facts, settings);
  return facts.map((f) => {
    const it = r.byKey.get(f.key);
    const ia = it ? r.byItem.get(it) : undefined;
    const ids = ia ? ia.areas.map((a) => a.areaId).filter((id) => id !== NO_AREA.id) : [];
    return { ...f, areas: ids };
  });
}
