// What the UI API needs from the outside, behind one object: storage, the viewer's Jira and Confluence, the queues
// and the clock. Production binds it to Forge; tests bind it to an in-memory database and recorded JSON.
import { randomUUID } from 'node:crypto';
import { Queue } from '@forge/events';
import { confluenceAsViewer, jiraAsViewer, type JiraClient } from '../jira/client';
import type { CaseEventBody } from '../storage/events';
import { forgeKv, type Kv } from '../storage/kvs';
import { applyMigrations } from '../storage/migrations';
import { Repo } from '../storage/repo';
import { forgeSql } from '../storage/sql';
import { retryStoppedCase } from '../jobs/case';
import type { RetryOptions } from '../jobs/case-run';
import { forgeSyncDeps, type SyncDeps } from '../jobs/sync';

export interface Services {
  kv: Kv;
  repo: Repo;
  now(): string;
  newId(): string;
  migrate(): Promise<unknown>;
  /** Jira as the person who invoked the resolver. */
  jira(): JiraClient;
  confluence(): JiraClient;
  syncDeps: SyncDeps;
  pushCase(body: CaseEventBody): Promise<void>;
  /** Starts a new job for a stopped case (the case builder owns the step machine). */
  retryCase(o: RetryOptions): Promise<{ jobId: string; caseId: string }>;
}

export const CASE_QUEUE_KEY = 'undertow-case';

export function forgeServices(): Services {
  const sync = forgeSyncDeps();
  const caseQueue = new Queue({ key: CASE_QUEUE_KEY });
  return {
    kv: sync.kv,
    repo: sync.repo,
    now: () => new Date().toISOString(),
    newId: () => randomUUID(),
    migrate: applyMigrations,
    jira: jiraAsViewer,
    confluence: confluenceAsViewer,
    syncDeps: sync,
    pushCase: async (body) => {
      await caseQueue.push({ body });
    },
    retryCase: retryStoppedCase,
  };
}

export { forgeKv, forgeSql };
