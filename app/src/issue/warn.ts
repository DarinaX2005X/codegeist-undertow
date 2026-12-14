// When does an issue's panel warn? Pure, no Forge imports: the resolver `getIssueContext` and the `issue-status`
// dynamic property both use it, so the lozenge and the panel never disagree.
//
// The rule (tuned on the Quayside sample, last 90 days: Payments warns, Search and Reporting stay quiet):
//   the area is among the 3 costliest (by leak hours),
//   and it lost at least 20 h,
//   and its leak share is at least 1.5x the typical area's (median share of the other areas),
//   and its leak hours are at least 2x the typical area's (median hours of the other areas).
// Both ratios are needed: a small area can leak a high share of a few hours, a big area can leak much without it being
// unusual for its size. With fewer than two other areas there is no "typical" and the panel stays quiet.
import type { AreaResult } from '../engine/types';

export const WARN_TOP = 3;
export const WARN_MIN_HOURS = 20;
export const WARN_SHARE_RATIO = 1.5;
export const WARN_HOURS_RATIO = 2;

const median = (v: number[]): number => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
};

export interface Standing {
  /** 1 = the costliest area; 0 = not ranked ("No area" or unknown). */
  rank: number;
  /** How many real areas there are (without "No area"). */
  areaCount: number;
  /** Median leak share of the other areas with hours. */
  typicalLeakShare: number;
  /** Median leak hours of the other areas with hours. */
  typicalLeakHours: number;
  warn: boolean;
}

export function standing(areas: readonly Pick<AreaResult, 'area' | 'leak' | 'leakShare' | 'allHours'>[], areaId: string): Standing {
  const ranked = areas.filter((a) => a.area.source !== 'none');
  const me = ranked.find((a) => a.area.id === areaId);
  const rank = me ? ranked.findIndex((a) => a.area.id === areaId) + 1 : 0;
  const others = ranked.filter((a) => a.area.id !== areaId && a.allHours > 0);
  const typicalLeakShare = median(others.map((a) => a.leakShare));
  const typicalLeakHours = median(others.map((a) => a.leak.hours));
  const warn =
    !!me &&
    others.length >= 2 &&
    rank > 0 &&
    rank <= WARN_TOP &&
    me.leak.hours >= WARN_MIN_HOURS &&
    me.leakShare >= typicalLeakShare * WARN_SHARE_RATIO &&
    me.leak.hours >= typicalLeakHours * WARN_HOURS_RATIO;
  return { rank, areaCount: ranked.length, typicalLeakShare, typicalLeakHours, warn };
}
