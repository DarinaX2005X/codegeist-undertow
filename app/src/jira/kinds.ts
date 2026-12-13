// Kind mapping (PLAN > Normalized input): issue type and labels decide whether an issue is a feature, a bug, an
// incident, debt work or other. `settings.kindMap` overrides the defaults; the matching is case-insensitive.
import type { Kind, Settings } from '../engine/types';

export type KindMap = Settings['kindMap'];

export const DEFAULT_KIND_MAP: KindMap = {
  feature: { types: ['Story', 'Feature', 'New Feature', 'Improvement'], labels: [] },
  bug: { types: ['Bug', 'Defect'], labels: [] },
  incident: { types: ['Incident'], labels: ['incident', 'postmortem'] },
  debt: { types: ['Tech Debt', 'Tech debt', 'Technical Debt'], labels: ['tech-debt', 'techdebt', 'debt', 'refactor', 'refactoring'] },
  other: { types: [], labels: [] },
};

const KINDS: Kind[] = ['feature', 'bug', 'incident', 'debt', 'other'];

/** Fills any kind the stored map lacks and trims empty strings, so a half-saved map never breaks classification. */
export function normalizeKindMap(input: Partial<KindMap> | undefined): KindMap {
  const out = {} as KindMap;
  for (const k of KINDS) {
    const given = input?.[k];
    out[k] = {
      types: clean(given?.types ?? DEFAULT_KIND_MAP[k].types),
      labels: clean(given?.labels ?? DEFAULT_KIND_MAP[k].labels),
    };
  }
  return out;
}

function clean(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    const t = String(s).trim();
    if (t && !seen.has(t.toLowerCase())) {
      seen.add(t.toLowerCase());
      out.push(t);
    }
  }
  return out;
}

const lower = (list: readonly string[]): Set<string> => new Set(list.map((s) => s.trim().toLowerCase()));

export interface KindInput {
  typeName: string;
  labels: readonly string[];
  /** The project has no Story-like type, so its Tasks are the features. */
  taskIsFeature: boolean;
}

/**
 * Incident (type or label) first: a bug labelled `incident` is an incident. A debt *type* beats the bug type, a debt
 * *label* does not (a Bug labelled `refactor` is still unplanned work). Features by type, Task counts when the project
 * has no Story type. Everything else is `other`.
 */
export function classifyKind(input: KindInput, kindMap: KindMap): Kind {
  const type = input.typeName.trim().toLowerCase();
  const labels = new Set(input.labels.map((l) => l.trim().toLowerCase()));
  const has = (set: Set<string>): boolean => [...labels].some((l) => set.has(l));
  const types = (k: Kind): Set<string> => lower(kindMap[k].types);
  const lbls = (k: Kind): Set<string> => lower(kindMap[k].labels);

  if (types('incident').has(type) || has(lbls('incident'))) return 'incident';
  if (types('debt').has(type)) return 'debt';
  if (types('bug').has(type) || has(lbls('bug'))) return 'bug';
  if (has(lbls('debt'))) return 'debt';
  if (types('feature').has(type) || has(lbls('feature'))) return 'feature';
  if (input.taskIsFeature && type === 'task') return 'feature';
  return 'other';
}

/** Story-like type names: a project that has none of them treats Task as its feature type. */
export function hasStoryLikeType(typeNames: readonly string[], kindMap: KindMap): boolean {
  const featureTypes = lower(kindMap.feature.types);
  return typeNames.some((t) => featureTypes.has(t.trim().toLowerCase()));
}
