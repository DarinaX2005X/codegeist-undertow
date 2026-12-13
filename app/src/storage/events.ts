// Bodies of the queue events, shared by whoever pushes and whoever consumes them. Events carry small cursors only
// (Forge allows 100 KB per event); bulk data stays in SQL.
import type { DatasetId } from '../engine/types';
import type { StatusCatalog } from '../jira/history';
import type { KindMap } from '../jira/kinds';

export interface SyncQuery {
  label: string;
  jql: string;
  /** Position in this query's result list. */
  nextPageToken?: string;
  done?: boolean;
}

export interface SyncEventBody {
  [key: string]: unknown;
  jobId: string;
  dataset: DatasetId;
  /** The real user the reads are made as. */
  accountId: string;
  mode: 'full' | 'incremental';
  /** `init` reads the site's facts once and plans the queries; `read` pages through them; `finish` computes and stores the maps. */
  phase: 'init' | 'read' | 'finish';
  /** Version the facts of this run are written with; also the new dataset syncVersion. */
  syncVersion: number;
  startedAt: string;
  projectKeys: string[];
  lookbackDays: number;
  queries: SyncQuery[];
  queryIndex: number;
  processed: number;
  total?: number;
  /** Consecutive rate-limit retries of the page in hand; reset by every page that gets through. */
  attempt: number;
  capped: boolean;
  /** Epics that issues point to but no query returned have been looked up. */
  epicsChecked?: boolean;
  /** Set by the `init` phase. */
  env?: SyncEnv;
}

/** Facts about the site read once at the start and carried in every event, so a resumed run reads the same way. */
export interface SyncEnv {
  siteUrl: string;
  utcOffsetMinutes: number;
  kindMap: KindMap;
  taskIsFeatureProjects: string[];
  storyPointsField?: string;
  epicLinkField?: string;
  catalog: StatusCatalog;
  statusNames: string[];
  /** Epic keys of existing cases, so their stories are read even outside the analysed projects. */
  caseEpicKeys: string[];
}

/** What the case builder (`case-consumer`) receives on queue `undertow-case`. */
export interface CaseEventBody {
  [key: string]: unknown;
  jobId: string;
  caseId: string;
  dataset: DatasetId;
  /** The user the writes are made as. */
  accountId: string;
  epicProjectKey: string;
  spaceId?: string;
}

export const MAX_ISSUES = 5000;
export const ISSUES_PER_EVENT = 500;
export const EVENT_BUDGET_MS = 600_000;
export const MAX_RATE_RETRIES = 6;
