// What every screen of the global page gets from the shell: where we are, whose data, which period, how to move.
import { createContext, useContext } from 'react';
import type { IssueKeyLink } from '@kit';
import type { Overview } from '@contract';
import type { DatasetId, PeriodKey } from '@engine-types';
import type { PeriodChoice } from './periods';

/** Paths the map and the area link to. Owners of the target screens register them in their routes.tsx. */
export const PATHS = {
  map: '/',
  area: (areaId: string) => `/area/${encodeURIComponent(areaId)}`,
  buildCase: (areaId: string) => `/area/${encodeURIComponent(areaId)}/case`,
  cases: '/cases',
  case: (caseId: string) => `/cases/${encodeURIComponent(caseId)}`,
  settings: '/settings',
  start: '/start',
};

export interface Shell {
  pathname: string;
  query: URLSearchParams;
  /** goes to a path inside Undertow, carrying ?dataset and ?period unless the path sets them */
  navigate(path: string, opts?: { replace?: boolean }): void;
  /** the same path as an address (for links that open in a new tab) */
  link(path: string): string;
  dataset: DatasetId;
  setDataset(d: DatasetId): void;
  period: PeriodKey;
  setPeriod(p: PeriodKey): void;
  periods: PeriodChoice[];
  overview: Overview;
  refreshOverview(): void;
  /** the instant the page computes "now" with, fixed for the session */
  now: string;
  /** how to show an issue key of the current dataset: a link into Jira, or plain text for the bundled sample */
  issueLink(key: string): IssueKeyLink;
  /** is a route registered for this path (case builder, settings…) */
  has(path: string): boolean;
}

export const ShellContext = createContext<Shell | null>(null);

export function useShell(): Shell {
  const s = useContext(ShellContext);
  if (!s) throw new Error('useShell outside the shell');
  return s;
}
