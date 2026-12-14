// `case-consumer`: binds the case builder (case-run.ts) to Forge: SQL, KVS, Jira and Confluence as the person who
// asked, the queue, the clock. The retry of a stopped case is exported for the resolver.
import { randomUUID } from 'node:crypto';
import { getAppContext } from '@forge/api';
import { Queue, type AsyncEvent } from '@forge/events';
import { confluenceAsAccount } from '../confluence/client';
import { jiraAsAccount } from '../jira/client';
import { forgeKv } from '../storage/kvs';
import { applyMigrations } from '../storage/migrations';
import { Repo } from '../storage/repo';
import { forgeSql } from '../storage/sql';
import { retryCase, runCase, type CaseDeps, type CaseJobBody, type RetryOptions } from './case-run';

const CASE_QUEUE_KEY = 'undertow-case';

function macroIds(): { appId: string; envId: string } | undefined {
  try {
    const ctx = getAppContext();
    const appId = String(ctx.appAri).split('app/')[1] ?? '';
    const envId = String(ctx.environmentAri).split('/').pop() ?? '';
    return appId && envId ? { appId, envId } : undefined;
  } catch {
    return undefined;
  }
}

export function forgeCaseDeps(): CaseDeps {
  const queue = new Queue({ key: CASE_QUEUE_KEY });
  return {
    repo: new Repo(forgeSql()),
    kv: forgeKv(),
    jira: jiraAsAccount,
    confluence: confluenceAsAccount,
    now: () => new Date().toISOString(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    push: async (body, delay) => {
      await queue.push({ body, ...(delay ? { delayInSeconds: Math.min(900, Math.max(1, Math.round(delay))) } : {}) });
    },
    newId: () => randomUUID(),
    macro: macroIds,
  };
}

export async function caseJob(event: AsyncEvent): Promise<void> {
  await applyMigrations();
  await runCase(forgeCaseDeps(), event.body as unknown as CaseJobBody);
}

/** For the resolver: retry the unfinished steps of a stopped case. */
export function retryStoppedCase(o: RetryOptions): Promise<{ jobId: string; caseId: string }> {
  return retryCase(forgeCaseDeps(), o);
}
